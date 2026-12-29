import { getConfig } from "@/config";
import type {
  RequestLogErrorGroup,
  RequestLogSample,
} from "@/db/models/request_log.model";
import { LATENCY_BUCKETS_MS } from "@/types";
import {
  evaluateHealth,
  HEALTH_THRESHOLDS,
  type HealthEvaluation,
  type HealthVerdict,
  type Incident,
  isSlowShare,
  percentOf,
} from "./health-rules";
import {
  busiestStrays,
  callsByRoute,
  keptWith,
  type MinuteCalls,
  minutesOf,
  type RouteCalls,
} from "./route-calls";
import { STRAY_KEY } from "./scope";
import {
  p95Latency,
  sumBuckets,
  type TrafficBucket,
  trafficOf,
} from "./traffic";
import { type SampleChunk, timeOf } from "./traffic-samples";
import type { TimeRange } from "./window";

/**
 * Every route judged by the health rules (`health-rules.ts`), the same rules
 * the API verdict follows, so the Overview, the routes tree and a route's
 * header always agree.
 *
 * Lower bound of each bucket of a latency histogram.
 */
const BUCKET_LOWER_BOUNDS = [0, ...LATENCY_BUCKETS_MS];

/**
 * What is wrong with a route over the lookback, worst first: failing on its
 * 5xx rate, slow on its p95, or answering many 4xx.
 */
export type RouteIssue = "failing" | "slow" | "client-errors";

/** A route's state in the tree, the header and "Needs attention". */
export type RouteState = RouteIssue | "recovered" | "healthy" | "idle";

/** A route's traffic over a window, with what went wrong. */
export interface RouteHealth {
  key: string;
  method: string;
  uri: string;
  traffic: TrafficBucket;
  issue: RouteIssue | null;
  /** Error groups, most frequent first. */
  errors: RequestLogErrorGroup[];
}

/** A route's health over the lookback: its traffic, its state and why. */
export interface RouteHealthState extends RouteHealth {
  state: RouteState;
  verdict: HealthVerdict;
  incident: Incident | null;
  durationMs: number | null;
  windows: HealthEvaluation["windows"];
  /** p95 of its measured calls over the lookback; null without any. */
  p95Ms: number | null;
  /** Its latest call over the lookback. */
  lastCall: Date;
  /** Its calls per minute over the lookback, hour by hour: what the rules read. */
  minutes: MinuteCalls[][];
}

function addErrors(
  groups: Map<string, RequestLogErrorGroup>,
  added: RequestLogErrorGroup,
): void {
  const key = `${added.status}|${added.message ?? ""}`;
  const group = groups.get(key);
  if (!group) {
    groups.set(key, { ...added });
    return;
  }
  group.count += added.count;
  if (added.first < group.first) group.first = added.first;
  if (added.last > group.last) group.last = added.last;
}

function addError(
  groups: Map<string, RequestLogErrorGroup>,
  sample: RequestLogSample,
): void {
  if (sample.statusCode < 400) return;
  const at = new Date(sample.timestamp);
  addErrors(groups, {
    status: sample.statusCode,
    message: sample.errorMessage ?? null,
    count: 1,
    first: at,
    last: at,
  });
}

/**
 * The issue a route's traffic over a whole window shows, if any, without the
 * recency the minute-by-minute evaluation adds: rates over at least
 * `minRequests` calls, a p95 (known from the histogram) for slowness.
 */
export function issueOf(
  traffic: TrafficBucket,
  slowThresholdMs: number,
): RouteIssue | null {
  if (traffic.requests < HEALTH_THRESHOLDS.minRequests) return null;
  if (
    traffic.serverErrors > 0 &&
    percentOf(traffic.serverErrors, traffic.requests) >=
      HEALTH_THRESHOLDS.degradedServerErrorRate
  ) {
    return "failing";
  }
  if (slowShareOf(traffic, slowThresholdMs)) return "slow";
  if (
    percentOf(traffic.clientErrors, traffic.requests) >=
    HEALTH_THRESHOLDS.clientErrorRate
  ) {
    return "client-errors";
  }
  return null;
}

/**
 * Whether a bucket's histogram puts its p95 at or above the threshold. The
 * slow calls are those of the buckets starting at or above the threshold:
 * exact when the threshold is one of the bounds, an undercount otherwise.
 */
function slowShareOf(traffic: TrafficBucket, slowThresholdMs: number): boolean {
  let slowCalls = 0;
  let counted = 0;
  traffic.histogram.forEach((count, index) => {
    counted += count;
    if (BUCKET_LOWER_BOUNDS[index] >= slowThresholdMs) slowCalls += count;
  });
  return isSlowShare(slowCalls, counted);
}

/** Sort error groups by count, the most recent first on a tie. */
function sortErrorGroups(
  groups: Iterable<RequestLogErrorGroup>,
): RequestLogErrorGroup[] {
  return [...groups].sort(
    (a, b) => b.count - a.count || b.last.getTime() - a.last.getTime(),
  );
}

/** The groups the store counted, an empty message merged with none, in order. */
export function mergeErrorGroups(
  counted: readonly RequestLogErrorGroup[],
): RequestLogErrorGroup[] {
  const groups = new Map<string, RequestLogErrorGroup>();
  for (const group of counted) addErrors(groups, group);
  return sortErrorGroups(groups.values());
}

const errorsOf = keptWith((calls: RouteCalls) => {
  const groups = new Map<string, RequestLogErrorGroup>();
  for (const sample of calls.samples) addError(groups, sample);
  return groups;
});

function groupByRoute(
  chunks: readonly SampleChunk[],
): Map<string, RouteCalls[]> {
  const calls = chunks.flatMap((chunk) => [...callsByRoute(chunk).values()]);
  const isStray = ({ key }: RouteCalls) => key === STRAY_KEY;
  const routes = new Map<string, RouteCalls[]>();
  for (const part of [
    ...calls.filter((each) => !isStray(each)),
    ...busiestStrays(calls.filter(isStray)),
  ]) {
    const parts = routes.get(part.key);
    if (parts) parts.push(part);
    else routes.set(part.key, [part]);
  }
  return routes;
}

function summarizeRoute(parts: RouteCalls[]): Omit<RouteHealth, "issue"> {
  const { key, method, uri } = parts[0];
  const groups = new Map<string, RequestLogErrorGroup>();
  for (const calls of parts) {
    for (const group of errorsOf(calls).values()) addErrors(groups, group);
  }
  return {
    key,
    method,
    uri,
    traffic: sumBuckets(parts.map(trafficOf)),
    errors: sortErrorGroups(groups.values()),
  };
}

/** Per-route traffic, errors and issue of the logged requests. */
export function computeRouteHealth(
  chunks: readonly SampleChunk[],
  slowThresholdMs: number = getConfig().requestSlownessThreshold,
): Map<string, RouteHealth> {
  return new Map(
    [...groupByRoute(chunks)].map(([key, parts]) => {
      const summary = summarizeRoute(parts);
      return [
        key,
        { ...summary, issue: issueOf(summary.traffic, slowThresholdMs) },
      ];
    }),
  );
}

function countSlowCalls(minutes: readonly MinuteCalls[][]): number {
  let slowCalls = 0;
  for (const list of minutes) {
    for (const minute of list) slowCalls += minute.slowCalls;
  }
  return slowCalls;
}

function routeStateOf(
  verdict: HealthVerdict,
  traffic: TrafficBucket,
  slowCalls: number,
): RouteState {
  if (verdict === "idle") return "idle";
  if (verdict === "down" || verdict === "degraded") return "failing";
  if (verdict === "recovered") return "recovered";
  if (isSlowShare(slowCalls, traffic.timed)) return "slow";
  if (
    traffic.requests >= HEALTH_THRESHOLDS.minRequests &&
    percentOf(traffic.clientErrors, traffic.requests) >=
      HEALTH_THRESHOLDS.clientErrorRate
  ) {
    return "client-errors";
  }
  return "healthy";
}

/**
 * Every route of `chunks` judged by the health rules at the end of
 * `lookback`: whether it fails now or recovered lately (minute by minute,
 * on its 5xx), and over the whole lookback whether it is slow (p95) or
 * answers many 4xx. Without a single 5xx a route can be neither failing nor
 * recovered: it skips the minute-by-minute pass. The stray paths not told
 * apart are one more entry, which counts in the totals but is no route to
 * judge: never listed, and without its errors, which may differ by path.
 */
export function evaluateRoutes(
  chunks: readonly SampleChunk[],
  lookback: TimeRange,
  slowThresholdMs: number = getConfig().requestSlownessThreshold,
): Map<string, RouteHealthState> {
  const routes = new Map<string, RouteHealthState>();
  for (const [key, parts] of groupByRoute(chunks)) {
    const summary = summarizeRoute(parts);
    const minutes = parts.map((calls) => minutesOf(calls, slowThresholdMs));
    const isJudged = key !== STRAY_KEY;
    const health: HealthEvaluation =
      isJudged && summary.traffic.serverErrors > 0
        ? evaluateHealth(minutes, lookback, false)
        : {
            verdict: "operational",
            incident: null,
            durationMs: null,
            windows: null,
          };
    const state = isJudged
      ? routeStateOf(health.verdict, summary.traffic, countSlowCalls(minutes))
      : "healthy";
    routes.set(key, {
      ...summary,
      ...(!isJudged && { errors: [] }),
      ...health,
      state,
      issue:
        state === "failing" || state === "slow" || state === "client-errors"
          ? state
          : null,
      p95Ms: p95Latency(summary.traffic),
      lastCall: new Date(
        Math.max(
          ...parts.flatMap(({ samples }) => samples.slice(-1).map(timeOf)),
        ),
      ),
      minutes,
    });
  }
  return routes;
}

const STATE_RANK: Record<RouteState, number> = {
  failing: 0,
  recovered: 1,
  slow: 2,
  "client-errors": 3,
  healthy: 4,
  idle: 5,
};

function impact(route: RouteHealthState): number {
  switch (route.state) {
    case "failing":
      return (route.verdict === "down" ? 1e12 : 0) + route.traffic.serverErrors;
    case "recovered":
      return route.incident?.end?.getTime() ?? 0;
    case "slow":
      return route.p95Ms ?? 0;
    default:
      return route.traffic.clientErrors;
  }
}

/** A route state "Needs attention" lists: every one but healthy and idle. */
type AttentionState = Exclude<RouteState, "healthy" | "idle">;

/** Whether `route` is in a state "Needs attention" lists. */
function needsAttention(
  route: RouteHealthState,
): route is RouteHealthState & { state: AttentionState } {
  return route.state !== "healthy" && route.state !== "idle";
}

/**
 * Routes that need a look, worst first: failing (down before degraded, then
 * by how many 5xx), recovered (the latest first), slow (by p95), then those
 * answering many 4xx. The last two come without an incident: one is a run of
 * 5xx, over by now, and says nothing of why they are listed.
 */
export function routesNeedingAttention(health: Iterable<RouteHealthState>) {
  return [...health]
    .filter(needsAttention)
    .map((route) =>
      route.verdict === "operational" ? { ...route, incident: null } : route,
    )
    .sort(
      (a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] || impact(b) - impact(a),
    );
}
