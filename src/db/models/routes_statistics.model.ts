import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import { GetEventRollup } from "@antelopejs/interface-event-store";
import { getConfig } from "../../config";
import { dayStartBefore } from "../../local-day";
import { MS_PER_DAY } from "../../types/constants";
import {
  type DayStatistics,
  LATENCY_BUCKETS_MS,
  type RouteStatistics,
} from "../../types/statistics";
import { RouteDays } from "../tables/request_log.table";
import {
  getRouteStatsKey,
  OldRouteStatistics,
  routesStatisticsTableName,
} from "../tables/routes_statistics.table";

/** The counts of a latency histogram, in its order. */
const LATENCY_FIGURES = [
  ...LATENCY_BUCKETS_MS.map((bound) => `under${bound}` as const),
  "slowest" as const,
];

function openDays() {
  return GetEventRollup(RouteDays);
}

type StoredDay = Awaited<
  ReturnType<ReturnType<typeof openDays>["read"]>
>[number];

/** The oldest day kept: as many days before today as the retention lasts. */
function oldestDay(): number {
  return dayStartBefore(
    new Date().setHours(0, 0, 0, 0),
    getConfig().statisticsLifetime / MS_PER_DAY,
  );
}

/**
 * The bucket a day counted elsewhere is stored in: the one before the bucket
 * that holds its local midnight. It has ended, even when the day is today, and
 * holds no request of that day, whose place the row would take.
 */
function restoredBucket(day: number): Date {
  return new Date((Math.floor(day / MS_PER_DAY) - 1) * MS_PER_DAY);
}

/** Selects the kept days from `firstDay` on, reading no bucket before theirs. */
function daysFrom(firstDay: number) {
  const first = Math.max(firstDay, oldestDay());
  return {
    from: restoredBucket(first),
    filter: [{ field: "day", op: "gte", value: new Date(first) }],
  } as const;
}

function figuresOf(day: DayStatistics) {
  const isTimed = day.timedRequestsCount > 0;
  return {
    ...Object.fromEntries(
      LATENCY_FIGURES.map((name, index) => [name, day.latencyHistogram[index]]),
    ),
    calls: day.requestsCount,
    clientErrors: day.clientErrorsCount,
    serverErrors: day.serverErrorsCount,
    timed: day.timedRequestsCount,
    totalMs: day.totalResponseTime,
    minMs: isTimed ? day.minResponseTime : null,
    maxMs: isTimed ? day.maxResponseTime : null,
  };
}

function dayOf(day: Date, figures: Omit<StoredDay, "start">): DayStatistics {
  const { timed, totalMs } = figures;
  return {
    day: day.getTime(),
    requestsCount: figures.calls,
    averageResponseTime: timed > 0 ? totalMs / timed : 0,
    minResponseTime: figures.minMs ?? 0,
    maxResponseTime: figures.maxMs ?? 0,
    totalResponseTime: totalMs,
    clientErrorsCount: figures.clientErrors,
    serverErrorsCount: figures.serverErrors,
    timedRequestsCount: timed,
    latencyHistogram: LATENCY_FIGURES.map((name) => figures[name]),
  };
}

function routesOf(rows: readonly Omit<StoredDay, "start">[]) {
  const routes = new Map<string, RouteStatistics>();
  for (const row of rows) {
    if (row.route === null || row.day === null) continue;
    const separator = row.route.indexOf(":");
    const route = routes.get(row.route) ?? {
      method: row.route.slice(0, separator),
      uri: row.route.slice(separator + 1),
      statistics: [],
    };
    route.statistics.push(dayOf(row.day, row));
    routes.set(row.route, route);
  }
  return [...routes.values()];
}

/** The figures of each route per local day, within the statistics retention. */
export class RouteStatisticsModel {
  /** Every route with a day kept from `firstDay` on, its days oldest first. */
  async getAll(firstDay = oldestDay()): Promise<RouteStatistics[]> {
    const rows = await openDays().read({
      groupBy: ["route", "day"],
      ...daysFrom(firstDay),
    });
    return routesOf(rows);
  }

  /** One route with its days from `firstDay` on, or undefined without any. */
  async getByRoute(
    method: string,
    uri: string,
    firstDay: number,
  ): Promise<RouteStatistics | undefined> {
    const route = getRouteStatsKey(method, uri);
    const { from, filter } = daysFrom(firstDay);
    const rows = await openDays().read({
      groupBy: ["route", "day"],
      from,
      filter: [{ field: "route", op: "eq", value: route }, ...filter],
    });
    return routesOf(rows)[0];
  }

  /**
   * Stores the kept days of `routes`, counted elsewhere, beside what the logged
   * requests count. A day given again takes the place of the one stored before,
   * so nothing counts twice, and is left alone when it has as many calls: a day
   * only ever gains calls. Returns how many days it wrote.
   */
  async restore(routes: readonly RouteStatistics[]): Promise<number> {
    const storedCalls = new Map<string, number>();
    for (const row of await openDays().read(daysFrom(oldestDay()))) {
      const day = Number(row.day);
      if (row.start.getTime() === restoredBucket(day).getTime()) {
        storedCalls.set(`${row.route} ${day}`, row.calls);
      }
    }
    const oldest = oldestDay();
    const changed = routes.flatMap(({ method, uri, statistics }) => {
      const route = getRouteStatsKey(method, uri);
      return statistics
        .filter(
          ({ day, requestsCount }) =>
            day >= oldest &&
            storedCalls.get(`${route} ${day}`) !== requestsCount,
        )
        .map((day) => ({
          ...figuresOf(day),
          start: restoredBucket(day.day),
          route,
          day: new Date(day.day),
        }));
    });
    await openDays().restore(changed);
    return changed.length;
  }
}

/** The one {@link RouteStatisticsModel}: caches tell their source by identity. */
export const routeStatistics = new RouteStatisticsModel();

/** The table the statistics were in before the event store, which only the copy reads. */
export class OldRouteStatisticsModel extends BasicDataModel(
  OldRouteStatistics,
  routesStatisticsTableName,
) {}
