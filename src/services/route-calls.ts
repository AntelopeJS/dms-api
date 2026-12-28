import { isNumber } from "@/guards";
import type { RequestLogSample } from "@/db/models/request_log.model";
import { scopeRouteKey } from "./scope";
import { type SampleChunk, timeOf } from "./traffic-samples";
import { bucketOf } from "./window";

/** The requests of one route in a chunk, sorted by time. */
export interface RouteCalls {
  key: string;
  method: string;
  uri: string;
  samples: RequestLogSample[];
}

/** `compute`, its result kept as long as the object it was computed from. */
export function keptWith<Source extends object, Value extends object>(
  compute: (source: Source) => Value,
): (source: Source) => Value {
  const values = new WeakMap<Source, Value>();
  return (source) => {
    const known = values.get(source);
    if (known) return known;
    const value = compute(source);
    values.set(source, value);
    return value;
  };
}

/** The requests of a chunk per route, by scope key. */
export const callsByRoute = keptWith((chunk: SampleChunk) => {
  const routes = new Map<string, RouteCalls>();
  for (const sample of chunk) {
    const key = scopeRouteKey(sample.method, sample.uri);
    const route = routes.get(key);
    if (route) route.samples.push(sample);
    else {
      const method = sample.method.toUpperCase();
      routes.set(key, { key, method, uri: sample.uri, samples: [sample] });
    }
  }
  return routes;
});

/** The duration of a logged call, or null when it was not measured. */
export function durationOf(
  sample: Pick<RequestLogSample, "responseTimeMs">,
): number | null {
  const ms = sample.responseTimeMs;
  return isNumber(ms) && Number.isFinite(ms) ? ms : null;
}

/**
 * The calls of one route in one minute, by outcome; in one hour, `minute` being
 * its start, for a past day counted by the hour.
 */
export interface MinuteCount {
  minute: number;
  requests: number;
  clientErrors: number;
  serverErrors: number;
}

/** The calls of one route in one minute, with what the health rules read. */
export interface MinuteCalls extends MinuteCount {
  /** Calls whose duration was measured, and those at or above the slow threshold. */
  timed: number;
  slowCalls: number;
  /** When its first 5xx, and its first slow call, were answered. */
  firstServerError: number | null;
  firstSlowCall: number | null;
}

const minutesOfCalls = new WeakMap<
  RouteCalls,
  { slowThresholdMs: number; minutes: MinuteCalls[] }
>();

function addToMinute(
  minute: MinuteCalls,
  sample: RequestLogSample,
  slowThresholdMs: number,
): void {
  minute.requests += 1;
  if (sample.statusCode >= 500) {
    minute.serverErrors += 1;
    minute.firstServerError ??= timeOf(sample);
  } else if (sample.statusCode >= 400) minute.clientErrors += 1;
  const ms = durationOf(sample);
  if (ms === null) return;
  minute.timed += 1;
  if (ms < slowThresholdMs) return;
  minute.slowCalls += 1;
  minute.firstSlowCall ??= timeOf(sample);
}

/** The calls of a route in a chunk, one entry per minute that saw any. */
export function minutesOf(
  calls: RouteCalls,
  slowThresholdMs: number,
): MinuteCalls[] {
  const known = minutesOfCalls.get(calls);
  if (known?.slowThresholdMs === slowThresholdMs) return known.minutes;
  const minutes: MinuteCalls[] = [];
  for (const sample of calls.samples) {
    const minute = bucketOf(timeOf(sample), "minute");
    let last = minutes.at(-1);
    if (!last || last.minute !== minute) {
      last = {
        minute,
        requests: 0,
        clientErrors: 0,
        serverErrors: 0,
        timed: 0,
        slowCalls: 0,
        firstServerError: null,
        firstSlowCall: null,
      };
      minutes.push(last);
    }
    addToMinute(last, sample, slowThresholdMs);
  }
  minutesOfCalls.set(calls, { slowThresholdMs, minutes });
  return minutes;
}
