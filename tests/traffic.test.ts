import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RequestLogFilters,
  RequestLogSample,
} from "@/db/models/request_log.model";
import { setConfig } from "@/config";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { getLiveTraffic } from "@/services/live";
import { getTrafficChart, loadRouteHealth } from "@/services/overview";
import { routeErrorGroups } from "@/services/route-errors";
import { evaluateRoutes } from "@/services/route-health";
import {
  emptyHistogram,
  histogramQuantile,
  latencyBucketIndex,
} from "@/services/statistics-utils";
import {
  addDay,
  emptyBucket,
  forgetRecentScan,
  loadErrorSamples,
  loadTraffic,
  p95Latency,
  sumBuckets,
  type TrafficModels,
} from "@/services/traffic";
import { pinnedNow, presetRange, resolveWindow } from "@/services/window";
import {
  type DayStatistics,
  MS_PER_DAY,
  MS_PER_HOUR,
  MS_PER_MINUTE,
} from "@/types";

/** The logs table, in memory: what `samples` reads, and how often. */
class FakeLogs {
  scans = 0;
  lastFilters: RequestLogFilters | undefined;
  constructor(readonly rows: RequestLogSample[]) {}

  async samples(filters: RequestLogFilters): Promise<RequestLogSample[]> {
    this.scans += 1;
    this.lastFilters = filters;
    return this.rows.filter(
      (row) =>
        (!filters.since || row.timestamp >= filters.since) &&
        (!filters.until || row.timestamp < filters.until) &&
        (filters.statusMin === undefined ||
          row.statusCode >= filters.statusMin),
    );
  }
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** The day rollups the capture would have written for `rows`, from `firstDay` on. */
function rollupsOf(rows: RequestLogSample[], firstDay?: number) {
  const days = new Map<number, DayStatistics>();
  for (const row of rows) {
    const day = startOfDay(row.timestamp.getTime());
    if (firstDay !== undefined && day < firstDay) continue;
    const stats = days.get(day) ?? {
      day,
      requestsCount: 0,
      minResponseTime: 0,
      maxResponseTime: 0,
      totalResponseTime: 0,
      clientErrorsCount: 0,
      serverErrorsCount: 0,
      timedRequestsCount: 0,
      latencyHistogram: emptyHistogram(),
    };
    stats.requestsCount += 1;
    if (row.responseTimeMs !== null) {
      stats.timedRequestsCount += 1;
      stats.latencyHistogram[latencyBucketIndex(row.responseTimeMs)] += 1;
    }
    stats.totalResponseTime += row.responseTimeMs ?? 0;
    stats.maxResponseTime = Math.max(
      stats.maxResponseTime,
      row.responseTimeMs ?? 0,
    );
    if (row.statusCode >= 500) stats.serverErrorsCount += 1;
    days.set(day, stats);
  }
  return [{ method: "GET", uri: "/a", statistics: [...days.values()] }];
}

/** One call every 20 minutes over the last 20 days, ending now. */
function history(now: number): RequestLogSample[] {
  const rows: RequestLogSample[] = [];
  for (let at = now - 20 * MS_PER_DAY; at < now; at += MS_PER_HOUR / 3) {
    rows.push({
      timestamp: new Date(at),
      method: "GET",
      uri: "/a",
      statusCode: rows.length % 10 === 0 ? 500 : 200,
      responseTimeMs: 40,
    });
  }
  return rows;
}

function rollupSource(rows: RequestLogSample[]) {
  return { getAll: async (firstDay?: number) => rollupsOf(rows, firstDay) };
}

function models(rows: RequestLogSample[]) {
  const logs = new FakeLogs(rows);
  const models: TrafficModels = { logs, stats: rollupSource(rows) };
  return { logs, models };
}

function countIn(rows: RequestLogSample[], from: Date, to: Date): number {
  return rows.filter((row) => row.timestamp >= from && row.timestamp < to)
    .length;
}

beforeEach(() => {
  clearAggregateCache();
  forgetRecentScan();
});

describe("rolling day windows", () => {
  it("split the day they share with the period before, counting it once", async () => {
    const now = pinnedNow();
    const rows = history(now.getTime());
    const { models: m } = models(rows);
    const current = presetRange("last-7-days", now);
    const previous = {
      from: new Date(current.from.getTime() - 7 * MS_PER_DAY),
      to: current.from,
    };
    const [a, b] = await Promise.all([
      loadTraffic(m, current, "day", null),
      loadTraffic(m, previous, "day", null),
    ]);
    expect(sumBuckets(a).requests).toBe(
      countIn(rows, current.from, current.to),
    );
    expect(sumBuckets(b).requests).toBe(
      countIn(rows, previous.from, previous.to),
    );
  });
});

describe("the day the log retention cuts", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    setConfig();
  });

  it.each(["UTC", "Europe/Paris", "America/New_York", "Pacific/Auckland"])(
    "is split between a period as long as the retention and the one before, in %s",
    async (zone) => {
      vi.stubEnv("TZ", zone);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-07T18:00:02.000Z"));
      setConfig({ requestLogRetention: 7 * MS_PER_DAY });
      const { from, to } = presetRange("last-7-days");
      const weekBefore = startOfDay(+from - 7 * MS_PER_DAY);
      const before = { from: new Date(weekBefore), to: from };
      const rows = history(+to);
      const firstKept = Math.floor(+from / MS_PER_DAY) * MS_PER_DAY;
      const logs = new FakeLogs(
        rows.filter(({ timestamp }) => +timestamp >= firstKept),
      );
      const m = { logs, stats: rollupSource(rows) };
      for (const range of [{ from, to }, before]) {
        const total = sumBuckets(await loadTraffic(m, range, "day", null));
        const inside = rows.filter(
          ({ timestamp }) => timestamp >= range.from && timestamp < range.to,
        );
        const failed = inside.filter(({ statusCode }) => statusCode >= 500);
        expect
          .soft([total.requests, total.serverErrors])
          .toEqual([inside.length, failed.length]);
      }
    },
  );
});

describe("shared computation", () => {
  it("scans the logs once for every block reading the last day", async () => {
    const now = pinnedNow();
    const { logs, models: m } = models(history(now.getTime()));
    const range = presetRange("last-24h", now);
    const [hourly, again, lastHour] = await Promise.all([
      loadTraffic(m, range, "hour", null),
      loadTraffic(m, range, "hour", new Set(["GET:/a"])),
      loadTraffic(m, presetRange("last-hour", now), "minute", null),
    ]);
    expect(logs.scans).toBe(1);
    expect(sumBuckets(hourly).requests).toBe(72);
    expect(sumBuckets(again).requests).toBe(72);
    expect(sumBuckets(lastHour).requests).toBe(3);
  });

  it("keeps the routes out of scope out of the sums", async () => {
    const now = pinnedNow();
    const { models: m } = models(history(now.getTime()));
    const buckets = await loadTraffic(
      m,
      presetRange("last-24h", now),
      "hour",
      new Set(["POST:/b"]),
    );
    expect(sumBuckets(buckets).requests).toBe(0);
  });
});

describe("the last day, as the clock moves", () => {
  afterEach(() => vi.useRealTimers());

  it("reads only its end again, catching a request stored late", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = pinnedNow(new Date("2026-10-10T12:00:02.000Z")).getTime();
    vi.setSystemTime(start);
    const rows = history(start);
    const { logs, models: m } = models(rows);
    await loadTraffic(m, presetRange("last-24h", pinnedNow()), "hour", null);
    expect(logs.scans).toBe(1);

    const late = (at: number): RequestLogSample => ({
      timestamp: new Date(at),
      method: "GET",
      uri: "/a",
      statusCode: 500,
      responseTimeMs: 40,
    });
    rows.push(late(start - 2_000), late(start + 3_000));
    vi.setSystemTime(start + 10_000);
    const range = presetRange("last-24h", pinnedNow());
    const buckets = await loadTraffic(m, range, "hour", null);
    expect(
      logs.scans,
      "Stored after the first scan: one timestamped just before its end, one after it.",
    ).toBe(2);
    expect(logs.lastFilters?.since).toEqual(new Date(start - 30_000));
    expect(sumBuckets(buckets).requests).toBe(
      countIn(rows, range.from, range.to),
    );
    expect(sumBuckets(buckets).serverErrors).toBe(
      rows.filter(
        (row) =>
          row.statusCode >= 500 &&
          row.timestamp >= range.from &&
          row.timestamp < range.to,
      ).length,
    );
  });

  it("reads only the new errors of a week ending now, the status unindexed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = pinnedNow(new Date("2026-10-10T12:00:02.000Z")).getTime();
    vi.setSystemTime(start);
    const rows = history(start);
    const { logs } = models(rows);
    await loadErrorSamples(
      logs,
      presetRange("last-7-days", pinnedNow()),
      null,
      500,
    );
    expect(logs.scans).toBe(1);

    rows.push(
      {
        timestamp: new Date(start - 2_000),
        method: "GET",
        uri: "/a",
        statusCode: 503,
        responseTimeMs: 40,
      },
      {
        timestamp: new Date(start + 3_000),
        method: "GET",
        uri: "/a",
        statusCode: 200,
        responseTimeMs: 40,
      },
    );
    vi.setSystemTime(start + 10_000);
    const range = presetRange("last-7-days", pinnedNow());
    const errors = await loadErrorSamples(logs, range, null, 500);
    expect(logs.scans).toBe(2);
    expect(logs.lastFilters).toMatchObject({
      since: new Date(start - 30_000),
      statusMin: 500,
    });
    expect(errors).toHaveLength(
      rows.filter(
        (row) =>
          row.statusCode >= 500 &&
          row.timestamp >= range.from &&
          row.timestamp < range.to,
      ).length,
    );

    const past = presetRange("last-7-days", new Date(start - MS_PER_DAY));
    await loadErrorSamples(logs, past, null, 500);
    expect(
      logs.lastFilters?.since,
      "A window in the past is scanned whole, and extends nothing.",
    ).toEqual(past.from);
  });

  it("counts today's new calls in a week, reading the days before once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = pinnedNow(new Date("2026-10-10T12:00:02.000Z")).getTime();
    vi.setSystemTime(start);
    const rows = history(start);
    const { models: m } = models(rows);
    const getAll = vi.spyOn(m.stats, "getAll");
    const week = async () => {
      const range = presetRange("last-7-days", pinnedNow());
      return sumBuckets(await loadTraffic(m, range, "day", null)).requests;
    };
    const before = await week();

    rows.push({
      timestamp: new Date(start + 3_000),
      method: "GET",
      uri: "/a",
      statusCode: 200,
      responseTimeMs: 40,
    });
    vi.setSystemTime(start + 10_000);
    getAll.mockClear();
    expect(await week()).toBe(before + 1);
    expect(getAll.mock.calls).toEqual([[startOfDay(start)]]);
  });
});

function recordStatusReads(rows: RequestLogSample[]) {
  const seen = new Set<RequestLogSample>();
  const recordedRows = rows.map((row) => {
    const { statusCode } = row;
    const copy = {
      ...row,
      get statusCode() {
        seen.add(copy);
        return statusCode;
      },
    };
    return copy;
  });
  return { rows: recordedRows, seen };
}

describe("the requests of the last day", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("are gone through once, but those of the first and last hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = pinnedNow(new Date("2026-10-10T12:20:02.000Z")).getTime();
    vi.setSystemTime(start);
    const { rows, seen } = recordStatusReads(history(start));
    const { logs, models: m } = models(rows);
    const live = Object.assign(logs, { statusCounts: async () => [] });
    const load = async () => {
      const window = resolveWindow(
        { preset: "last-24h", comparison: "previous-period" },
        "last-24h",
      );
      await loadRouteHealth(m);
      await getTrafficChart(m, window, null);
      await getLiveTraffic(live, null, { preset: "last-24h" });
    };
    await load();
    expect(seen.size).toBe(2 * 72);

    seen.clear();
    await load();
    expect(seen.size, "Another load on the same step.").toBe(0);

    vi.setSystemTime(start + 25 * MS_PER_MINUTE);
    await load();
    const { from, to } = presetRange("last-24h", pinnedNow());
    const edges = [from, to, new Date(from.getTime() - MS_PER_DAY)];
    const settled = [...seen].filter((row) =>
      edges.every(
        (edge) => Math.abs(+row.timestamp - edge.getTime()) >= MS_PER_HOUR,
      ),
    );
    expect(settled).toEqual([]);
  });

  it("are all counted on the night the clock goes back", async () => {
    vi.stubEnv("TZ", "Europe/Brussels");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-25T12:00:02.000Z"));
    const { models: m } = models(history(Date.now()));
    const range = presetRange("last-24h", pinnedNow());
    const buckets = await loadTraffic(m, range, "hour", null);
    expect(new Date(range.from).getTimezoneOffset()).toBe(-120);
    expect(range.to.getTimezoneOffset()).toBe(-60);
    expect(sumBuckets(buckets).requests).toBe(72);
  });
});

describe("the past days of statistics", () => {
  afterEach(() => vi.useRealTimers());

  it.each([3, 7])("count October %i, 4:00, to today, 8:00", async (day) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 9, 7, 18));
    const rows = history(Date.now());
    const { models: m } = models(rows);
    const from = new Date(2026, 9, day, 4);
    const to = new Date(2026, 9, 7, 8);
    const total = sumBuckets(await loadTraffic(m, { from, to }, "day", null));
    expect(total.requests).toBe(countIn(rows, from, to));
  });

  it("stay in memory while the figures of many other routes come and go", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = pinnedNow(new Date("2026-10-10T12:00:02.000Z")).getTime();
    vi.setSystemTime(start);
    const { models: m } = models(history(start));
    const getAll = vi.spyOn(m.stats, "getAll");
    const week = () => presetRange("last-7-days", pinnedNow());
    await loadTraffic(m, week(), "day", null);

    const logs = { errorGroups: () => Promise.resolve([]) };
    for (let index = 0; index < 100; index += 1) {
      const route = { method: "GET", path: `/other/${index}` };
      await routeErrorGroups({ logs }, route, week());
    }
    vi.setSystemTime(start + 10_000);
    getAll.mockClear();
    await loadTraffic(m, week(), "day", null);

    expect(getAll.mock.calls).toEqual([[startOfDay(start)]]);
  });
});

describe("the day before the last day, as the clock moves", () => {
  afterEach(() => vi.useRealTimers());

  it("is read whole only once, dropping what left it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = pinnedNow(new Date("2026-10-10T12:00:02.000Z")).getTime();
    vi.setSystemTime(start);
    const rows = history(start);
    const { logs, models: m } = models(rows);
    const dayBefore = () => {
      const { from } = presetRange("last-24h", pinnedNow());
      return { from: new Date(from.getTime() - MS_PER_DAY), to: from };
    };
    await loadTraffic(m, dayBefore(), "hour", null);

    vi.setSystemTime(start + MS_PER_HOUR);
    const range = dayBefore();
    const buckets = await loadTraffic(m, range, "hour", null);
    expect(logs.lastFilters?.since).toEqual(
      new Date(start - MS_PER_DAY - 30_000),
    );
    expect(sumBuckets(buckets).requests).toBe(
      countIn(rows, range.from, range.to),
    );
  });
});

/** 100 calls over the last 20 hours, from 2,000 to 2,313 ms. */
function slowRoute(now: number): RequestLogSample[] {
  return Array.from({ length: 100 }, (_, index) => ({
    timestamp: new Date(now - (index + 1) * 12 * 60_000),
    method: "GET",
    uri: "/pdf",
    statusCode: 200,
    responseTimeMs: 2000 + Math.round((index * 313) / 99),
  }));
}

describe("one p95 per route and window", () => {
  it("is exact over the logs, the same as the health rules', never above the max", async () => {
    const now = pinnedNow();
    const rows = slowRoute(now.getTime());
    const { models: m } = models(rows);
    const range = presetRange("last-24h", now);
    const total = sumBuckets(await loadTraffic(m, range, "hour", null));
    const health = evaluateRoutes([rows.toReversed()], range, 1000).get(
      "GET:/pdf",
    );
    expect(total.maxLatency).toBe(2313);
    expect(p95Latency(total)).toBe(health?.p95Ms);
    expect(p95Latency(total)).toBeLessThanOrEqual(total.maxLatency);
  });

  it("stays within the measured range when read off a histogram", () => {
    const histogram = emptyHistogram();
    for (let ms = 2000; ms <= 2313; ms += 1) {
      histogram[latencyBucketIndex(ms)] += 1;
    }
    const p95 = histogramQuantile(histogram, 0.95, { min: 2000, max: 2313 });
    expect(
      p95,
      "The bucket [2000, 3000) alone would put it near 2,950 ms.",
    ).toBeGreaterThan(2000);
    expect(p95).toBeLessThanOrEqual(2313);
    const open = emptyHistogram();
    open[open.length - 1] = 10;
    expect(histogramQuantile(open, 0.95, { min: 12_000, max: 15_000 })).toBe(
      14_850,
    );
  });

  it("reads the p95 of rollup days off their histograms", () => {
    const day = (start: number, histogram: number[]) => {
      const bucket = emptyBucket(start);
      addDay(bucket, {
        day: start,
        requestsCount: 10,
        timedRequestsCount: 10,
        minResponseTime: 40,
        maxResponseTime: 180,
        totalResponseTime: 1000,
        clientErrorsCount: 0,
        serverErrorsCount: 0,
        latencyHistogram: histogram,
      });
      return bucket;
    };
    const kept = emptyHistogram();
    kept[latencyBucketIndex(60)] = 9;
    kept[latencyBucketIndex(180)] = 1;
    const total = sumBuckets([day(0, kept), day(MS_PER_DAY, kept)]);
    const p95 = p95Latency(total);
    expect(p95).not.toBeNull();
    expect(p95).toBeLessThanOrEqual(180);
    expect(p95Latency(emptyBucket(0))).toBeNull();
  });
});
