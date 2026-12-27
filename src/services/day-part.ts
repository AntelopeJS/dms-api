import { LATENCY_BUCKETS_MS } from "@/types";
import type { TrafficBucket } from "./traffic";
import { horizonOf } from "./window";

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
