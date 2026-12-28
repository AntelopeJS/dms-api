import type {
  CountSlices,
  RequestLogFilters,
  RequestLogSample,
  RequestLogStatusCount,
} from "@/db/models/request_log.model";
import type { LiveTraffic } from "@/services/live";
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from "@/types";

/**
 * The logs table, in memory: the rows `samples` reads and over which ranges,
 * and the calls `statusCounts` counts the way the database groups them, with
 * how many groups each count returned.
 */
export class FakeLogs {
  ranges: [number, number][] = [];
  groups: number[] = [];
  constructor(readonly rows: RequestLogSample[]) {}

  private within(filters: RequestLogFilters): RequestLogSample[] {
    return this.rows.filter(
      (row) =>
        (!filters.since || row.timestamp >= filters.since) &&
        (!filters.until || row.timestamp < filters.until),
    );
  }

  async samples(filters: RequestLogFilters): Promise<RequestLogSample[]> {
    this.ranges.push([
      filters.since?.getTime() ?? 0,
      filters.until?.getTime() ?? 0,
    ]);
    return this.within(filters);
  }

  async statusCounts(
    filters: RequestLogFilters,
    slices: CountSlices = { every: "minute" },
  ): Promise<RequestLogStatusCount[]> {
    const [length, origin] =
      slices.every === "hour"
        ? [MS_PER_HOUR, slices.origin.getTime()]
        : [MS_PER_MINUTE, 0];
    const groups = new Map<string, RequestLogStatusCount>();
    for (const row of this.within(filters)) {
      const at = row.timestamp.getTime();
      const minute = Math.floor((at - origin) / length) * length + origin;
      const { method, uri } = row.isStray ? { method: "", uri: "" } : row;
      const call = [method, uri, minute, row.statusCode].join(" ");
      const group = groups.get(call) ?? {
        method,
        uri,
        isStray: row.isStray,
        minute,
        statusCode: row.statusCode,
        requests: 0,
      };
      group.requests += 1;
      groups.set(call, group);
    }
    this.groups.push(groups.size);
    return [...groups.values()];
  }
}

/**
 * Calls over the `days` days before `now` on two routes, `/a` also logged as
 * `/a/`: every status class, several calls of one route and status in the same
 * minute, calls on the first and the last millisecond of a minute and around
 * local midnight.
 */
export function mixedHistory(now: Date, days: number): RequestLogSample[] {
  const statuses = [200, 201, 302, 399, 400, 404, 499, 500, 503];
  const routes: [string, string][] = [
    ["GET", "/a"],
    ["GET", "/a/"],
    ["POST", "/b"],
  ];
  const rows: RequestLogSample[] = [];
  const add = (at: number) => {
    const [method, uri] = routes[rows.length % routes.length];
    rows.push({
      timestamp: new Date(at),
      method,
      uri,
      statusCode: statuses[rows.length % statuses.length],
      responseTimeMs: 10,
    });
  };
  const end = now.getTime();
  for (let at = end - days * MS_PER_DAY; at < end; at += 47 * MS_PER_MINUTE) {
    const minute = Math.floor(at / MS_PER_MINUTE) * MS_PER_MINUTE;
    add(minute);
    add(minute + 59_999);
    for (let tie = 0; tie < 3; tie += 1) add(at + 13_500);
  }
  for (let day = 1; day < days; day += 1) {
    const midnight = new Date(now);
    midnight.setDate(midnight.getDate() - day);
    midnight.setHours(0, 0, 0, 0);
    add(midnight.getTime() - 1);
    add(midnight.getTime());
  }
  return rows;
}

/**
 * The bars as read from every row: a call counts in the bar of its minute
 * when that minute starts at or after the minute of `from` and before `to`,
 * and a call of today when it falls inside the range.
 */
export function barsFromRows(
  rows: RequestLogSample[],
  traffic: LiveTraffic,
  keys: Set<string> | null,
) {
  const from = new Date(traffic.from).getTime();
  const to = new Date(traffic.to).getTime();
  const today = new Date(traffic.refreshedAt).setHours(0, 0, 0, 0);
  const counted = rows.filter((row) => {
    const at = row.timestamp.getTime();
    const minute = Math.floor(at / MS_PER_MINUTE) * MS_PER_MINUTE;
    const key = `${row.method}:${row.uri.replace(/\/+$/, "")}`;
    return (
      (!keys || keys.has(key)) &&
      minute >= Math.floor(from / MS_PER_MINUTE) * MS_PER_MINUTE &&
      minute < to &&
      (at < today || (at >= Math.max(from, today) && at < to))
    );
  });
  return traffic.buckets.map(({ start }) => {
    const inBar = counted.filter((row) => {
      const at = row.timestamp.getTime();
      const minute = Math.floor(at / MS_PER_MINUTE) * MS_PER_MINUTE;
      return minute >= start && minute < start + traffic.bucketMs;
    });
    const serverErrors = inBar.filter((row) => row.statusCode >= 500).length;
    const clientErrors = inBar.filter(
      (row) => row.statusCode >= 400 && row.statusCode < 500,
    ).length;
    return {
      start,
      success: inBar.length - clientErrors - serverErrors,
      clientErrors,
      serverErrors,
    };
  });
}
