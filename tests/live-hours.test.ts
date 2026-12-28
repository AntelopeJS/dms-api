import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type EventAggregateRequest,
  type EventSelection,
  internal,
} from "@antelopejs/interface-event-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  requestLogs,
  type RequestLogSample,
} from "@/db/models/request_log.model";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { getLiveTraffic } from "@/services/live";
import { forgetDayCounts, forgetRecentScan } from "@/services/traffic";
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from "@/types";
import { barsFromRows, FakeLogs, mixedHistory } from "./helpers/logged-calls";

const NOW = new Date("2026-10-07T15:00:02.000Z");

function callAt(at: number): RequestLogSample {
  return {
    timestamp: new Date(at),
    method: "GET",
    uri: "/a",
    statusCode: 200,
    responseTimeMs: 10,
  };
}

function forgetAll(): void {
  clearAggregateCache();
  forgetRecentScan();
  forgetDayCounts();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  forgetAll();
});

afterEach(() => vi.useRealTimers());

describe("the counts asked of the store", () => {
  it("are by the minute unless hours are asked, which start at their origin", async () => {
    const asked: EventAggregateRequest[] = [];
    ImplementInterface(
      { aggregate: internal.aggregate },
      {
        aggregate: async (
          _selection: EventSelection,
          request: EventAggregateRequest,
        ) => {
          asked.push(request);
          return [];
        },
      },
    );
    const origin = new Date(MS_PER_HOUR / 2);
    await requestLogs.statusCounts({});
    await requestLogs.statusCounts({}, { every: "hour", origin });
    expect(
      asked.map(({ groups }) => groups.find((group) => "everyMs" in group)),
      "The routes' calls, then those no route answered.",
    ).toEqual(
      [
        { as: "minute", everyMs: MS_PER_MINUTE, origin: new Date(0) },
        { as: "minute", everyMs: MS_PER_HOUR, origin },
      ].flatMap((slices) => [slices, slices]),
    );
  });
});

/** Clocks off the UTC hour, `now`, and the minutes ahead of UTC 8 days before and now. */
const ODD_CLOCKS: [string, string, number, number][] = [
  ["Asia/Kolkata", "2026-10-07T15:00:02.000Z", 330, 330],
  ["Asia/Kathmandu", "2026-10-07T15:00:02.000Z", 345, 345],
  ["Australia/Adelaide", "2026-10-07T15:20:02.000Z", 570, 630],
  ["Australia/Lord_Howe", "2026-10-07T15:20:02.000Z", 630, 660],
  ["Australia/Lord_Howe", "2026-04-08T03:40:02.000Z", 660, 630],
  ["America/St_Johns", "2026-11-05T09:10:02.000Z", -150, -210],
];

/** Moves the server to `zone` at `at`, and reads the clock 8 days before and now. */
function moveTo(zone: string, at: string) {
  vi.stubEnv("TZ", zone);
  const now = new Date(at);
  vi.setSystemTime(now);
  const daysAgo = (days: number) => new Date(now.getTime() - days * MS_PER_DAY);
  return {
    now,
    offsets: [daysAgo(8), now].map((date) => -date.getTimezoneOffset()),
    halfPast: (days: number) =>
      new Date(daysAgo(days).setUTCMinutes(30, 0, 0)).toISOString(),
    midnight: (days: number) =>
      new Date(daysAgo(days).setHours(0, 0, 0, 0)).toISOString(),
  };
}

describe("bars of an hour or more", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("count a past day by the hour, not by the minute", async () => {
    const rows: RequestLogSample[] = [];
    const end = NOW.getTime();
    for (let at = end - 8 * MS_PER_DAY; at < end; at += MS_PER_MINUTE) {
      rows.push(callAt(at));
    }
    const logs = new FakeLogs(rows);
    await getLiveTraffic(logs, null, { preset: "last-7-days" }, NOW);
    expect(logs.groups).toHaveLength(7);
    expect(
      Math.max(...logs.groups),
      "One route and one status: a group per hour of the day.",
    ).toBeLessThanOrEqual(25);
  });

  it.each(ODD_CLOCKS)(
    "draw every row counted one by one in %s at %s",
    async (zone, at, before, after) => {
      const { now, offsets, halfPast, midnight } = moveTo(zone, at);
      expect(offsets).toEqual([before, after]);
      const hour = `${MS_PER_HOUR}`;
      const halfHour = `${MS_PER_HOUR / 2}`;
      const rows = mixedHistory(now, 32);
      const logs = new FakeLogs(rows);
      for (const query of [
        { preset: "last-7-days" },
        { preset: "last-30-days" },
        { from: halfPast(4.5), bucket: halfHour },
        { from: halfPast(4.5), bucket: hour },
        { from: halfPast(9), to: halfPast(1.4) },
        { from: halfPast(9), to: halfPast(1.4), bucket: hour },
        { from: midnight(9), to: midnight(1) },
        { from: midnight(9), to: midnight(1), bucket: hour },
        { from: midnight(14), to: midnight(6), bucket: hour },
      ]) {
        const traffic = await getLiveTraffic(logs, null, query, now);
        expect(traffic.buckets, JSON.stringify(query)).toEqual(
          barsFromRows(rows, traffic, null),
        );
        expect(traffic.total).toBeGreaterThan(0);
        if ("bucket" in query) {
          expect(`${traffic.bucketMs}`).toBe(query.bucket);
        }
      }
    },
  );

  it.each(ODD_CLOCKS)(
    "leave out the calls right before and right after a range in %s at %s",
    async (zone, at) => {
      const { now, halfPast, midnight } = moveTo(zone, at);
      for (const [from, to] of [
        [halfPast(9), halfPast(1.4)],
        [midnight(9), midnight(1)],
        [midnight(9), halfPast(1.4)],
        [halfPast(9), midnight(1)],
      ]) {
        const [start, end] = [Date.parse(from), Date.parse(to)];
        const outside: RequestLogSample[] = [];
        for (let away = 0; away < MS_PER_DAY; away += 7 * MS_PER_MINUTE) {
          outside.push(callAt(start - 1 - away), callAt(end + away));
        }
        for (const bucket of [undefined, `${MS_PER_HOUR}`]) {
          forgetAll();
          const range = { from, to, bucket };
          const read = (rows: RequestLogSample[]) =>
            getLiveTraffic(new FakeLogs(rows), null, range, now);
          expect((await read(outside)).total, JSON.stringify(range)).toBe(0);
          forgetAll();
          const edges = [callAt(start), callAt(end - 1)];
          expect((await read([...outside, ...edges])).total).toBe(2);
        }
      }
    },
  );
});
