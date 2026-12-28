import { getConfig } from "@/config";
import type { RequestLogModel } from "@/db";
import type {
  RequestLogFilters,
  RequestLogSample,
} from "@/db/models/request_log.model";
import { LATE_LOG_MS, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from "@/types";
import { aggregateMemo } from "./aggregate-cache";
import { scopeRouteKey } from "./scope";
import {
  CACHE_QUANTUM_MS,
  isPresetSpan,
  pinnedNow,
  type TimeRange,
} from "./window";

/**
 * The logged requests the traffic aggregates are built from: one scan of the
 * last day shared by every reader, and rolling scans extended by their new
 * rows rather than read again on each live tick.
 *
 * What the traffic reads of the logs: the reduced rows of a range.
 */
export type SampleSource = Pick<RequestLogModel, "samples">;

/** Route scope: `METHOD:uri` keys, or null for every route. */
export type ScopeKeys = Set<string> | null;

function inScope(keys: ScopeKeys, method: string, uri: string): boolean {
  return !keys || keys.has(scopeRouteKey(method, uri));
}

export function scopeId(keys: ScopeKeys): string {
  return keys ? [...keys].join() : "*";
}

/**
 * Health, "Needs attention", the routes tree and the 24h charts all read the
 * last day of requests: it is loaded once and the others slice it.
 */
export const RECENT_SPAN_MS = MS_PER_DAY;

/**
 * Requests of one hour of the clock, sorted by time. The scan of a rolling
 * range keeps the chunk of a past hour as it is, the same array on every live
 * tick, so what is computed from a chunk can be kept with it: a tick then
 * costs the hours that changed, not the whole day.
 */
export type SampleChunk = readonly RequestLogSample[];

export function timeOf(sample: RequestLogSample): number {
  return sample.timestamp.getTime();
}

function elapsedHourOf(at: number): number {
  const minutes = new Date(at).getMinutes();
  return at - minutes * MS_PER_MINUTE - (at % MS_PER_MINUTE);
}

function splitByHour(samples: RequestLogSample[]): SampleChunk[] {
  const chunks: SampleChunk[] = [];
  let start = 0;
  while (start < samples.length) {
    const hour = elapsedHourOf(timeOf(samples[start]));
    const end = lowerBound(samples, hour + MS_PER_HOUR);
    chunks.push(samples.slice(start, end));
    start = end;
  }
  return chunks;
}

/** `[range.from, range.to)` of the logs, by one scan, sorted by time. */
export async function scanSamples(
  model: SampleSource,
  range: TimeRange,
  filters: RequestLogFilters = {},
): Promise<SampleChunk[]> {
  const to = range.to.getTime();
  const rows = await model.samples({
    ...filters,
    since: range.from,
    until: range.to,
  });
  return splitByHour(
    rows
      .filter((sample) => timeOf(sample) < to)
      .sort((a, b) => timeOf(a) - timeOf(b)),
  );
}

function lowerBound(samples: SampleChunk, at: number): number {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (timeOf(samples[middle]) < at) low = middle + 1;
    else high = middle;
  }
  return low;
}

const sampleSets = aggregateMemo<SampleChunk[]>();
const errorSets = aggregateMemo<SampleChunk[]>();

/** The requests of `[from, to)`: a chunk wholly inside is the same array. */
export function chunksBetween(
  chunks: readonly SampleChunk[],
  from: number,
  to: number,
): SampleChunk[] {
  const inside: SampleChunk[] = [];
  for (const chunk of chunks) {
    const start = lowerBound(chunk, from);
    const end = lowerBound(chunk, to);
    if (end - start === chunk.length) inside.push(chunk);
    else if (end > start) inside.push(chunk.slice(start, end));
  }
  return inside;
}

function slice(chunks: SampleChunk[], range: TimeRange): SampleChunk[] {
  return chunksBetween(chunks, range.from.getTime(), range.to.getTime());
}

function joinAtSharedHour(
  earlier: SampleChunk[],
  later: SampleChunk[],
): SampleChunk[] {
  const last = earlier.at(-1);
  const first = later.at(0);
  if (
    !last ||
    !first ||
    elapsedHourOf(timeOf(last[0])) !== elapsedHourOf(timeOf(first[0]))
  ) {
    return [...earlier, ...later];
  }
  return [...earlier.slice(0, -1), last.concat(first), ...later.slice(1)];
}

export function rangeKey(range: TimeRange): string {
  return `${range.from.getTime()}:${range.to.getTime()}`;
}

/** A rolling range last scanned, what the next scan of it extends. */
interface RollingScan {
  model: SampleSource;
  from: number;
  to: number;
  chunks: SampleChunk[];
}

/**
 * The rows of `range` under `filters`, from the `previous` scan of the same
 * rolling range when it holds its start: its clock moves every few seconds
 * and a page in live mode asks again as often, so rather than reading the
 * whole range again, the previous one is kept, its start trimmed, and only
 * its last `lateMs`, where late rows may have appeared since, and what came
 * after are read.
 */
async function extendScan(
  previous: RollingScan | undefined,
  model: SampleSource,
  range: TimeRange,
  filters: RequestLogFilters = {},
  lateMs = LATE_LOG_MS,
): Promise<SampleChunk[]> {
  const from = range.from.getTime();
  if (
    !previous ||
    previous.model !== model ||
    previous.from > from ||
    previous.to > range.to.getTime() ||
    previous.to - lateMs <= from
  ) {
    return scanSamples(model, range, filters);
  }
  const tail = previous.to - lateMs;
  const fresh = await scanSamples(
    model,
    { from: new Date(tail), to: range.to },
    filters,
  );
  return joinAtSharedHour(chunksBetween(previous.chunks, from, tail), fresh);
}

/**
 * Keeps `scan` under `key`, as the last one kept, unless a later one of the
 * same range is there.
 */
function keepScan(
  scans: Map<string, RollingScan>,
  key: string,
  scan: RollingScan,
): void {
  const kept = scans.get(key);
  if (kept && kept.to > scan.to) return;
  scans.delete(key);
  scans.set(key, scan);
}

/** The rolling ranges last scanned: the last two days, and the errors' windows. */
let rollingScans = new Map<string, RollingScan>();

async function scanRolling(
  key: string,
  model: SampleSource,
  range: TimeRange,
  filters?: RequestLogFilters,
): Promise<SampleChunk[]> {
  const scans = rollingScans;
  const chunks = await extendScan(scans.get(key), model, range, filters);
  keepScan(scans, key, {
    model,
    from: range.from.getTime(),
    to: range.to.getTime(),
    chunks,
  });
  return chunks;
}

/**
 * How late a request of a route may be stored and still be counted by the next
 * scan of it. After an outage of the database, it comes once the appends before
 * it and its own first try have timed out.
 */
const ROUTE_LATE_MS = 5 * MS_PER_MINUTE;

/** Bound on the requests kept for all the routes, under 300 bytes each. */
const MAX_ROUTE_SAMPLES = 200_000;

/** How long a route nobody reads is kept: past the slowest live refresh, a minute. */
const ROUTE_IDLE_MS = 2 * MS_PER_MINUTE;

/** The routes last scanned, the last one read at the end. */
let routeScans = new Map<string, RollingScan>();

function keepRouteScan(
  scans: Map<string, RollingScan>,
  key: string,
  scan: RollingScan,
): void {
  keepScan(scans, key, scan);
  let kept = 0;
  for (const [each, { chunks }] of [...scans].reverse()) {
    const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
    if (kept + size > MAX_ROUTE_SAMPLES) scans.delete(each);
    else kept += size;
  }
  const { to } = scan;
  setTimeout(() => {
    if (routeScans.get(key)?.to === to) routeScans.delete(key);
  }, ROUTE_IDLE_MS).unref();
}

/**
 * The API requests of one route in `range`, which ends now, oldest first. A
 * page left open on a route asks again every few seconds, so its last scan is
 * extended, and kept until nobody has read the route for
 * {@link ROUTE_IDLE_MS}. A log retention shorter than the range removes
 * requests from inside it: the whole range is then read every time.
 */
export async function scanRoute(
  model: SampleSource,
  range: TimeRange,
  route: { routeMethod: string; uri: string },
): Promise<RequestLogSample[]> {
  const scans = routeScans;
  const key = scopeRouteKey(route.routeMethod, route.uri);
  const from = range.from.getTime();
  const to = range.to.getTime();
  const isKept = getConfig().requestLogRetention >= to - from;
  if (!isKept) scans.delete(key);
  const chunks = await extendScan(
    scans.get(key),
    model,
    range,
    route,
    ROUTE_LATE_MS,
  );
  if (isKept) keepRouteScan(scans, key, { model, from, to, chunks });
  return chunks.flat();
}

function isDayBefore(range: TimeRange, recent: TimeRange): boolean {
  const from = range.from.getTime();
  const to = range.to.getTime();
  return (
    to - from === RECENT_SPAN_MS &&
    Math.abs(recent.from.getTime() - to) <= CACHE_QUANTUM_MS
  );
}

/**
 * Forget the rolling ranges scanned, with the aggregate cache: for tests, and
 * once stored logs are rewritten. The scans under way keep theirs in the map
 * they began with, which nothing reads any more.
 */
export function forgetRecentScan(): void {
  rollingScans = new Map();
  routeScans = new Map();
}

/**
 * Every logged request of `range`, every route, hour by hour. A range
 * inside the last day is sliced out of the shared recent scan; any other is
 * scanned once and cached under its bounds. A caller with its own clock asks
 * up to a few seconds past the pinned "now": those requests are left for the
 * next tick.
 */
export async function samplesIn(
  model: SampleSource,
  range: TimeRange,
): Promise<SampleChunk[]> {
  const now = pinnedNow();
  const recent: TimeRange = {
    from: new Date(now.getTime() - RECENT_SPAN_MS),
    to: now,
  };
  if (
    range.from >= recent.from &&
    range.to.getTime() <= now.getTime() + CACHE_QUANTUM_MS
  ) {
    const chunks = await sampleSets.cached(`samples:${rangeKey(recent)}`, () =>
      scanRolling("recent", model, recent),
    );
    return slice(chunks, range);
  }
  const chunks = await sampleSets.cached(`samples:${rangeKey(range)}`, () =>
    isDayBefore(range, recent)
      ? scanRolling("day-before", model, range)
      : scanSamples(model, range),
  );
  return slice(chunks, range);
}

/**
 * The rows of `range` answered with at least `minStatus`; a rolling preset
 * (ending now) extends the last scan of the same length. A range of any other
 * length is not kept: one from a fixed start has a new length on every read.
 */
async function scanErrors(
  model: SampleSource,
  range: TimeRange,
  minStatus: 400 | 500,
): Promise<SampleChunk[]> {
  const filters = { statusMin: minStatus };
  const to = range.to.getTime();
  const span = to - range.from.getTime();
  const isPast = to < pinnedNow().getTime() - CACHE_QUANTUM_MS;
  if (isPast || !isPresetSpan(span)) return scanSamples(model, range, filters);
  const key = `errors:${minStatus}:${span}`;
  return scanRolling(key, model, range, filters);
}

/**
 * Logged requests of `range` answered with at least `minStatus`: what error
 * groups and incidents read, far fewer rows than the whole traffic over a
 * week. Still, the logs keep no index on the status: finding them reads the
 * whole range. A range ending now (the activity journal, read every few
 * seconds in live mode) extends its last scan instead, by its new rows.
 */
export async function loadErrorSamples(
  model: SampleSource,
  range: TimeRange,
  keys: ScopeKeys,
  minStatus: 400 | 500,
): Promise<RequestLogSample[]> {
  if (keys && keys.size === 0) return [];
  const chunks = await errorSets.cached(
    `errors:${minStatus}:${rangeKey(range)}`,
    () => scanErrors(model, range, minStatus),
  );
  const samples = slice(chunks, range).flat();
  return keys
    ? samples.filter((sample) => inScope(keys, sample.method, sample.uri))
    : samples;
}
