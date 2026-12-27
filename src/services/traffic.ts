import type { RequestLogModel, RouteStatisticsModel } from "@/db";
import type {
  RequestLogSample,
  RequestLogStatusCount,
} from "@/db/models/request_log.model";
import { createMemo } from "@/memo";
import { getConfig } from "@/config";
import { type DayStatistics, LATE_LOG_MS, type RouteStatistics } from "@/types";
import { aggregateMemo, CACHE_TTL_MS } from "./aggregate-cache";
import {
  callsByRoute,
  durationOf,
  keptWith,
  type MinuteCount,
  minutesOf,
  type RouteCalls,
} from "./route-calls";
import { logHorizon, withoutPart } from "./day-part";
import { scopeRouteKey } from "./scope";
import {
  emptyHistogram,
  exactQuantile,
  histogramQuantile,
  latencyBucketIndex,
} from "./statistics-utils";
import {
  chunksBetween,
  rangeKey,
  type SampleChunk,
  samplesIn,
  type SampleSource,
  type ScopeKeys,
  scanSamples,
  timeOf,
} from "./traffic-samples";
import {
  bucketOf,
  bucketStarts,
  CACHE_QUANTUM_MS,
  pinnedNow,
  type TimeRange,
  type WindowGranularity,
} from "./window";

export {
  forgetRecentScan,
  loadErrorSamples,
  RECENT_SPAN_MS,
  type SampleSource,
  type ScopeKeys,
} from "./traffic-samples";

/** What the traffic reads of the logs to count past days: the database's counts. */
export type CountSource = Pick<RequestLogModel, "statusCounts">;
/** What the traffic reads of the day rollups: all of them. */
export type RollupSource = Pick<RouteStatisticsModel, "getAll">;
/** The two stores a window's traffic is read from. */
export interface TrafficModels {
  logs: SampleSource;
  stats: RollupSource;
}

/** Requests of one bucket of time, split by outcome. */
export interface TrafficBucket {
  start: number;
  requests: number;
  clientErrors: number;
  serverErrors: number;
  /** Sum and extremes of the measured durations. */
  totalLatency: number;
  maxLatency: number;
  minLatency: number;
  /** Calls whose duration was measured. */
  timed: number;
  /**
   * Measured durations per bucket of `LATENCY_BUCKETS_MS`, what a p95 is
   * estimated from when the durations are not kept.
   */
  histogram: number[];
  /**
   * Every measured duration, while every part of the bucket comes from the
   * logs: the p95 is then exact. Null (or absent) once a day rollup is in.
   * The first list is the bucket's own; the others belong to the buckets
   * folded into it, shared rather than copied.
   */
  durations?: number[][] | null;
}

export function emptyBucket(start: number): TrafficBucket {
  return {
    start,
    requests: 0,
    clientErrors: 0,
    serverErrors: 0,
    totalLatency: 0,
    maxLatency: 0,
    minLatency: 0,
    timed: 0,
    histogram: emptyHistogram(),
    durations: [[]],
  };
}

function addLatency(bucket: TrafficBucket, min: number, max: number): void {
  bucket.minLatency =
    bucket.timed === 0 ? min : Math.min(bucket.minLatency, min);
  bucket.maxLatency = Math.max(bucket.maxLatency, max);
}

/** Fold one logged request into its bucket. */
export function addSample(
  bucket: TrafficBucket,
  sample: Pick<RequestLogSample, "statusCode" | "responseTimeMs">,
): void {
  const ms = durationOf(sample);
  if (ms !== null) {
    addLatency(bucket, ms, ms);
    bucket.totalLatency += ms;
    bucket.histogram[latencyBucketIndex(ms)] += 1;
    bucket.durations?.[0].push(ms);
    bucket.timed += 1;
  }
  bucket.requests += 1;
  if (sample.statusCode >= 500) bucket.serverErrors += 1;
  else if (sample.statusCode >= 400) bucket.clientErrors += 1;
}

/** Add the counts of `histogram` to the target's. */
function addHistogram(target: TrafficBucket, histogram: number[]): void {
  histogram.forEach((count, index) => {
    target.histogram[index] += count;
  });
}

/** Add the durations of a part holding `timed` measured calls. */
function addDurations(
  target: TrafficBucket,
  durations: number[][] | null | undefined,
  timed: number,
): void {
  if (timed === 0 || !target.durations) return;
  if (!durations) {
    target.durations = null;
    return;
  }
  for (const list of durations) {
    if (list.length > 0) target.durations.push(list);
  }
}

/** Fold one day rollup into its bucket. */
export function addDay(bucket: TrafficBucket, day: DayStatistics): void {
  if (day.requestsCount === 0) return;
  const timed = day.timedRequestsCount;
  if (timed > 0) addLatency(bucket, day.minResponseTime, day.maxResponseTime);
  addDurations(bucket, null, timed);
  bucket.timed += timed;
  bucket.requests += day.requestsCount;
  bucket.totalLatency += day.totalResponseTime;
  bucket.clientErrors += day.clientErrorsCount;
  bucket.serverErrors += day.serverErrorsCount;
  addHistogram(bucket, day.latencyHistogram);
}

/** Fold `bucket` into `total`. */
function addBucket(total: TrafficBucket, bucket: TrafficBucket): void {
  if (bucket.requests === 0) return;
  if (bucket.timed > 0) {
    addLatency(total, bucket.minLatency, bucket.maxLatency);
  }
  addDurations(total, bucket.durations, bucket.timed);
  total.timed += bucket.timed;
  total.requests += bucket.requests;
  total.totalLatency += bucket.totalLatency;
  total.clientErrors += bucket.clientErrors;
  total.serverErrors += bucket.serverErrors;
  addHistogram(total, bucket.histogram);
}

/** The sum of `buckets`, as one bucket starting at the first. */
export function sumBuckets(buckets: TrafficBucket[]): TrafficBucket {
  const total = emptyBucket(buckets[0]?.start ?? 0);
  for (const bucket of buckets) addBucket(total, bucket);
  return total;
}

/** Average of the measured durations; 0 without any. */
export function averageLatency(bucket: TrafficBucket): number {
  const timed = bucket.timed;
  return timed > 0 ? bucket.totalLatency / timed : 0;
}

const P95 = 0.95;

/**
 * The p95 of the measured durations: the one reading every block shares, so
 * a route has one p95 per window wherever it is shown. Exact (nearest rank)
 * while the bucket kept its durations, which every window read from the logs
 * does; estimated from the histogram otherwise, always within the bucket's
 * min and max. Null without a measured call.
 */
export function p95Latency(bucket: TrafficBucket): number | null {
  if (bucket.timed === 0) return null;
  const exact = bucket.durations && exactQuantile(bucket.durations, P95);
  return (
    exact ??
    histogramQuantile(bucket.histogram, P95, {
      min: bucket.minLatency,
      max: bucket.maxLatency,
    })
  );
}

/** Share (0-1) of the calls answered with a 4xx or a 5xx. */
export function errorShare(bucket: TrafficBucket): number {
  return bucket.requests > 0
    ? (bucket.clientErrors + bucket.serverErrors) / bucket.requests
    : 0;
}

/** Share (0-1) of the calls answered with a 5xx. */
export function serverErrorShare(bucket: TrafficBucket): number {
  return bucket.requests > 0 ? bucket.serverErrors / bucket.requests : 0;
}

/** Share (0-1) of the calls answered with a 4xx. */
export function clientErrorShare(bucket: TrafficBucket): number {
  return bucket.requests > 0 ? bucket.clientErrors / bucket.requests : 0;
}

/** Per-route traffic over a window, every route bucketed on the same starts. */
export interface WindowTraffic {
  starts: number[];
  routes: Map<string, TrafficBucket[]>;
}

function emptyBuckets(starts: number[]): TrafficBucket[] {
  return starts.map(emptyBucket);
}

export const trafficOf = keptWith((calls: RouteCalls) => {
  const bucket = emptyBucket(0);
  for (const sample of calls.samples) addSample(bucket, sample);
  return bucket;
});

function bucketByRoute(
  chunks: SampleChunk[],
  starts: number[],
): Map<string, TrafficBucket[]> {
  const routes = new Map<string, TrafficBucket[]>();
  for (const [position, start] of starts.entries()) {
    const end = starts[position + 1] ?? Infinity;
    for (const chunk of chunksBetween(chunks, start, end)) {
      for (const [key, calls] of callsByRoute(chunk)) {
        let buckets = routes.get(key);
        if (!buckets) {
          buckets = emptyBuckets(starts);
          routes.set(key, buckets);
        }
        addBucket(buckets[position], trafficOf(calls));
      }
    }
  }
  return routes;
}

/** One minute of one route on a past day: what a partial day is summed from. */
interface MinuteTraffic {
  minute: number;
  bucket: TrafficBucket;
}

/** A past day of logs, per route and per minute. */
type DayProfile = Map<string, MinuteTraffic[]>;

const dayProfiles = aggregateMemo<DayProfile | null>();
const rollups = aggregateMemo<RouteStatistics[]>();
const windowTraffics = aggregateMemo<WindowTraffic>();

/** One value: the past days of every route, until the day or retention changes. */
const pastRollups = aggregateMemo<RouteStatistics[]>(1);

/** A past day does not change: what is read of it is kept for hours. */
const PAST_DAY_TTL_MS = 6 * 60 * 60 * 1000;

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function nextDay(dayStart: number): number {
  const date = new Date(dayStart);
  date.setDate(date.getDate() + 1);
  return date.getTime();
}

/**
 * How long what is read of the day starting at `dayStart` is kept. A day that
 * just ended may still get its last requests, so it is read again soon.
 */
function pastDayTtl(dayStart: number): number {
  const settledAt = nextDay(dayStart) + LATE_LOG_MS;
  return Date.now() < settledAt ? CACHE_TTL_MS : PAST_DAY_TTL_MS;
}

/**
 * The minute-by-minute traffic of the day starting at `dayStart`, or null
 * when all its logs are past the retention. A rolling 7-day window starts in
 * the middle of a day: the rollup of that day holds the whole of it, the
 * profile the part inside the window. The profile of the day the retention
 * cuts is only sure from {@link logHorizon} on.
 */
function dayProfile(
  model: SampleSource,
  dayStart: number,
): Promise<DayProfile | null> {
  return dayProfiles.cached(
    `profile:${dayStart}`,
    async () => {
      if (nextDay(dayStart) <= logHorizon()) return null;
      const range = {
        from: new Date(dayStart),
        to: new Date(nextDay(dayStart)),
      };
      const chunks = await scanSamples(model, range);
      const profile: DayProfile = new Map();
      for (const sample of chunks.flat()) {
        const key = scopeRouteKey(sample.method, sample.uri);
        const minute = bucketOf(timeOf(sample), "minute");
        const minutes = profile.get(key) ?? [];
        let last = minutes[minutes.length - 1];
        if (!last || last.minute !== minute) {
          last = { minute, bucket: emptyBucket(minute) };
          minutes.push(last);
          profile.set(key, minutes);
        }
        addSample(last.bucket, sample);
      }
      return profile;
    },
    pastDayTtl(dayStart),
  );
}

/**
 * The calls per minute of the routes in scope over `range`, from the logs: one
 * entry per route and per minute that saw any.
 */
export async function loggedMinutes(
  model: SampleSource,
  range: TimeRange,
  keys: ScopeKeys,
): Promise<MinuteCount[]> {
  if (keys && keys.size === 0) return [];
  const { requestSlownessThreshold } = getConfig();
  const minutes: MinuteCount[] = [];
  for (const chunk of await samplesIn(model, range)) {
    for (const [key, calls] of callsByRoute(chunk)) {
      if (keys && !keys.has(key)) continue;
      minutes.push(...minutesOf(calls, requestSlownessThreshold));
    }
  }
  return minutes;
}

/** A past day of logs, per route and per minute, counts only. */
type DayCounts = Map<string, MinuteCount[]>;

/**
 * The counted past days, kept apart from the aggregate cache: a 30-day
 * histogram holds 30 of them, which would push every other aggregate out.
 * Bounded by the longest log retention the histogram reads.
 */
const MAX_COUNTED_DAYS = 400;
const countedDays = createMemo<DayCounts>(MAX_COUNTED_DAYS, PAST_DAY_TTL_MS);

/** Forget the counted days: for tests, with the aggregate cache. */
export function forgetDayCounts(): void {
  countedDays.clear();
}

/** Fold the calls the database counted per status code into their minute. */
function countStatuses(rows: RequestLogStatusCount[]): DayCounts {
  const routes = new Map<string, Map<number, MinuteCount>>();
  for (const row of rows) {
    const key = scopeRouteKey(row.method, row.uri);
    const minutes = routes.get(key) ?? new Map<number, MinuteCount>();
    routes.set(key, minutes);
    const count = minutes.get(row.minute) ?? {
      minute: row.minute,
      requests: 0,
      clientErrors: 0,
      serverErrors: 0,
    };
    minutes.set(row.minute, count);
    count.requests += row.requests;
    if (row.statusCode >= 500) count.serverErrors += row.requests;
    else if (row.statusCode >= 400) count.clientErrors += row.requests;
  }
  return new Map(
    [...routes].map(([key, minutes]) => [key, [...minutes.values()]]),
  );
}

/**
 * The calls per route and per minute of the past day starting at
 * `dayStart`, counted by the database: read once, then kept for hours, since
 * a past day no longer changes. A day the retention already cut holds what
 * is left of it.
 */
function dayCounts(model: CountSource, dayStart: number): Promise<DayCounts> {
  return countedDays.cached(
    `${dayStart}`,
    async () =>
      countStatuses(
        await model.statusCounts({
          since: new Date(dayStart),
          until: new Date(nextDay(dayStart)),
        }),
      ),
    pastDayTtl(dayStart),
  );
}

/**
 * The calls per minute of the routes in scope over `range`, one entry per
 * route and per minute that saw any: what a histogram of days or weeks is
 * summed from, rather than every request of the window. Past days come
 * from their counts, read once each; today from the logs of the last day,
 * which every live block already shares.
 */
export async function minuteCounts(
  model: SampleSource & CountSource,
  range: TimeRange,
  keys: ScopeKeys,
): Promise<MinuteCount[]> {
  if (keys && keys.size === 0) return [];
  const from = range.from.getTime();
  const to = range.to.getTime();
  const today = startOfDay(pinnedNow().getTime());
  const counts: MinuteCount[] = [];
  const keep = (entry: MinuteCount) => {
    if (entry.minute >= bucketOf(from, "minute") && entry.minute < to) {
      counts.push(entry);
    }
  };
  const days: number[] = [];
  for (let day = startOfDay(from); day < Math.min(to, today);) {
    days.push(day);
    day = nextDay(day);
  }
  const past = await Promise.all(days.map((day) => dayCounts(model, day)));
  for (const routes of past) {
    for (const [key, minutes] of routes) {
      if (keys && !keys.has(key)) continue;
      minutes.forEach(keep);
    }
  }
  if (to > today) {
    const recent = { from: new Date(Math.max(from, today)), to: range.to };
    (await loggedMinutes(model, recent, keys)).forEach(keep);
  }
  return counts;
}

/**
 * The part of a day bucket on one side of `boundary`, from its profile: its
 * own calls, durations and histogram, never the whole day's (a whole day's
 * p95 could exceed the part's max).
 */
function partialDay(
  day: TrafficBucket,
  minutes: MinuteTraffic[] | undefined,
  keep: (minute: number) => boolean,
): TrafficBucket {
  const part = emptyBucket(day.start);
  for (const entry of minutes ?? []) {
    if (keep(entry.minute)) addBucket(part, entry.bucket);
  }
  return part;
}

/**
 * The part of a day bucket before the minute `end`. The retention cuts the
 * logs of its oldest day from the start: that day's part is the whole day
 * without what came from `end` on, which the logs still hold.
 */
function dayUntil(
  day: TrafficBucket,
  minutes: MinuteTraffic[] | undefined,
  end: number,
): TrafficBucket {
  if (day.start >= logHorizon()) {
    return partialDay(day, minutes, (minute) => minute < end);
  }
  return withoutPart(
    day,
    partialDay(day, minutes, (minute) => minute >= end),
  );
}

function daysOf(
  routes: RouteStatistics[],
  keep: (day: number) => boolean,
): RouteStatistics[] {
  return routes.map((route) => ({
    ...route,
    statistics: route.statistics.filter(({ day }) => keep(day)),
  }));
}

function loadPastRollups(
  model: RollupSource,
  today: number,
): Promise<RouteStatistics[]> {
  return pastRollups.cached(
    `past-rollups:${today}:${getConfig().statisticsLifetime}`,
    async () => daysOf(await model.getAll(), (day) => day < today),
    pastDayTtl(startOfDay(today - 1)),
  );
}

/** The day rollups, shared by the blocks of a page. */
export function loadRollups(model: RollupSource): Promise<RouteStatistics[]> {
  return rollups.cached(
    "rollups",
    async () => {
      const today = startOfDay(Date.now());
      const [past, current] = await Promise.all([
        loadPastRollups(model, today),
        model.getAll(today),
      ]);
      const routes = new Map<string, RouteStatistics>();
      for (const route of [
        ...past,
        ...daysOf(current, (day) => day >= today),
      ]) {
        const key = scopeRouteKey(route.method, route.uri);
        const known = routes.get(key)?.statistics ?? [];
        const statistics = [...known, ...route.statistics];
        if (statistics.length > 0) routes.set(key, { ...route, statistics });
      }
      return [...routes.values()];
    },
    CACHE_QUANTUM_MS,
  );
}

/**
 * Per-route day buckets over `range`, from the rollups. A bound that falls
 * inside a past day trims that day with its profile, so a rolling window and
 * the period before it split the day between them instead of both counting
 * all of it. Today's rollup already stops at now.
 */
async function dayTraffic(
  models: TrafficModels,
  range: TimeRange,
): Promise<WindowTraffic> {
  const starts = bucketStarts(range, "day");
  const from = range.from.getTime();
  const to = range.to.getTime();
  const today = startOfDay(Date.now());
  const headDay = startOfDay(from);
  const tailDay = startOfDay(to - 1);
  const [rollups, head, tail] = await Promise.all([
    loadRollups(models.stats),
    from > headDay ? dayProfile(models.logs, headDay) : null,
    to < nextDay(tailDay) && tailDay < today
      ? dayProfile(models.logs, tailDay)
      : null,
  ]);
  const index = new Map(starts.map((start, position) => [start, position]));
  const fromMinute = bucketOf(from, "minute");
  const toMinute = bucketOf(to, "minute");
  const routes = new Map<string, TrafficBucket[]>();
  for (const route of rollups) {
    const key = scopeRouteKey(route.method, route.uri);
    const buckets = emptyBuckets(starts);
    for (const day of route.statistics) {
      const position = index.get(day.day);
      if (position !== undefined) addDay(buckets[position], day);
    }
    if (head) {
      buckets[0] = partialDay(
        buckets[0],
        head.get(key),
        (minute) => minute >= fromMinute,
      );
    }
    if (tail) {
      const last = buckets.length - 1;
      buckets[last] = dayUntil(buckets[last], tail.get(key), toMinute);
    }
    routes.set(key, buckets);
  }
  return { starts, routes };
}

/**
 * Per-route traffic over `range`: minute and hour buckets from the logs, day
 * buckets from the rollups (which outlive the logs and are cheaper to read).
 * Cached per range, so every block of a page reads the same computation.
 */
export function windowTraffic(
  models: TrafficModels,
  range: TimeRange,
  granularity: WindowGranularity,
): Promise<WindowTraffic> {
  return windowTraffics.cached(
    `traffic:${granularity}:${rangeKey(range)}`,
    async () => {
      if (granularity === "day") return dayTraffic(models, range);
      const starts = bucketStarts(range, granularity);
      const chunks = await samplesIn(models.logs, range);
      return { starts, routes: bucketByRoute(chunks, starts) };
    },
  );
}

/** The traffic of the routes in scope, summed bucket by bucket. */
export function scopeTraffic(
  traffic: WindowTraffic,
  keys: ScopeKeys,
): TrafficBucket[] {
  const total = emptyBuckets(traffic.starts);
  for (const [key, buckets] of traffic.routes) {
    if (keys && !keys.has(key)) continue;
    buckets.forEach((bucket, position) => addBucket(total[position], bucket));
  }
  return total;
}

/** Traffic over `range` of the routes in scope, bucketed. */
export async function loadTraffic(
  models: TrafficModels,
  range: TimeRange,
  granularity: WindowGranularity,
  keys: ScopeKeys,
): Promise<TrafficBucket[]> {
  return scopeTraffic(await windowTraffic(models, range, granularity), keys);
}
