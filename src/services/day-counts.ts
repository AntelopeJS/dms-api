import type { RequestLogModel } from "@/db";
import type {
  CountSlices,
  RequestLogStatusCount,
} from "@/db/models/request_log.model";
import { createMemo } from "@/memo";
import { PAST_DAY_TTL_MS, pastDayTtl } from "./day-part";
import type { MinuteCount } from "./route-calls";
import { scopeRouteKey } from "./scope";
import { nextDay } from "./window";

/** What the traffic reads of the logs to count past days: the database's counts. */
export type CountSource = Pick<RequestLogModel, "statusCounts">;
/** A past day of logs, per route and per slice of time, counts only. */
type DayCounts = Map<string, MinuteCount[]>;

/**
 * The counted past days, kept apart from the aggregate cache: a 30-day
 * histogram holds 30 of them, which would push every other aggregate out.
 * A day counted by the hour and by the minute takes two entries; past the
 * bound the oldest are counted again.
 */
const MAX_COUNTED_DAYS = 400;
const countedDays = createMemo<DayCounts>(MAX_COUNTED_DAYS, PAST_DAY_TTL_MS);

/** Forget the counted days: for tests, with the aggregate cache. */
export function forgetDayCounts(): void {
  countedDays.clear();
}

/** Fold the calls the database counted per status code into their slice. */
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
 * The calls per route and per slice of the past day starting at `dayStart`,
 * counted by the database: read once per kind of slice, then kept for hours,
 * since a past day no longer changes. A day the retention already cut holds
 * what is left of it.
 */
export function dayCounts(
  model: CountSource,
  dayStart: number,
  slices: CountSlices,
): Promise<DayCounts> {
  const phase = slices.every === "hour" ? slices.origin.getTime() : 0;
  return countedDays.cached(
    `${dayStart}:${slices.every}:${phase}`,
    async () =>
      countStatuses(
        await model.statusCounts(
          { since: new Date(dayStart), until: new Date(nextDay(dayStart)) },
          slices,
        ),
      ),
    pastDayTtl(dayStart),
  );
}
