import { LATE_LOG_MS, LATENCY_BUCKETS_MS } from "@/types";
import { CACHE_TTL_MS } from "./aggregate-cache";
import type { TrafficBucket } from "./traffic";
import { horizonOf, nextDay } from "./window";

/** A past day does not change: what is read of it is kept for hours. */
export const PAST_DAY_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * How long what is read of the day starting at `dayStart` is kept. A day that
 * just ended may still get its last requests, so it is read again soon.
 */
export function pastDayTtl(dayStart: number): number {
  const settledAt = nextDay(dayStart) + LATE_LOG_MS;
  return Date.now() < settledAt ? CACHE_TTL_MS : PAST_DAY_TTL_MS;
}

/** The oldest instant the logs are sure to be kept from. */
export function logHorizon(): number {
  return horizonOf("hour", new Date()).getTime();
}

/** The highest duration a histogram can count, up to `max`. */
function highestCounted(histogram: number[], max: number): number {
  const top = histogram.findLastIndex((count) => count > 0);
  return Math.min(max, LATENCY_BUCKETS_MS[top] ?? max);
}

/**
 * What is left of `day` without `rest`, a part of it: exact counts, and
 * extremes no wider than the day's.
 */
export function withoutPart(
  day: TrafficBucket,
  rest: TrafficBucket,
): TrafficBucket {
  const left = (whole: number, part: number) => Math.max(0, whole - part);
  const histogram = day.histogram.map((count, index) =>
    left(count, rest.histogram[index]),
  );
  return {
    ...day,
    requests: left(day.requests, rest.requests),
    clientErrors: left(day.clientErrors, rest.clientErrors),
    serverErrors: left(day.serverErrors, rest.serverErrors),
    totalLatency: left(day.totalLatency, rest.totalLatency),
    timed: left(day.timed, rest.timed),
    maxLatency: highestCounted(histogram, day.maxLatency),
    histogram,
    durations: null,
  };
}
