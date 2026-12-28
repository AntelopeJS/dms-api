import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type EventAggregateRequest,
  type EventSelection,
  internal,
} from "@antelopejs/interface-event-store";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  requestLogs,
  type RequestLogSample,
} from "@/db/models/request_log.model";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { getLiveTraffic } from "@/services/live";
import {
  forgetDayCounts,
  forgetRecentScan,
  loadTraffic,
  sumBuckets,
  type TrafficModels,
  windowTraffic,
} from "@/services/traffic";
import { presetRange } from "@/services/window";
import { MS_PER_DAY, MS_PER_MINUTE } from "@/types";
import { serveEvents } from "./helpers/events";
import { FakeLogs } from "./helpers/logged-calls";

const NOW = new Date("2026-10-07T15:00:00.000Z");
const STRAYS = 1_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  clearAggregateCache();
  forgetRecentScan();
  forgetDayCounts();
});

afterEach(() => vi.useRealTimers());

/** One call to each of 1,000 made-up paths and 100 to `/a`, evenly over `spanMs` up to now. */
function rowsOver(spanMs: number): RequestLogSample[] {
  const at = (index: number, count: number) =>
    new Date(NOW.getTime() - MS_PER_MINUTE - (index * spanMs) / count);
  return [
    ...Array.from({ length: STRAYS }, (_, index) => ({
      timestamp: at(index, STRAYS),
      method: "GET",
      uri: `/made-up/${index}`,
      isStray: true,
      statusCode: 404,
      responseTimeMs: null,
    })),
    ...Array.from({ length: 100 }, (_, index) => ({
      timestamp: at(index, 100),
      method: "GET",
      uri: "/a",
      statusCode: 200,
      responseTimeMs: 10,
    })),
  ];
}

function modelsOf(rows: RequestLogSample[]): TrafficModels {
  return { logs: new FakeLogs(rows), stats: { getAll: async () => [] } };
}

it("count in the traffic of the last day, in one entry for all their paths", async () => {
  const models = modelsOf(rowsOver(MS_PER_DAY / 2));
  const range = presetRange("last-24h", NOW);
  const { routes } = await windowTraffic(models, range, "hour");
  expect(routes.size).toBe(2);

  const all = sumBuckets(await loadTraffic(models, range, "hour", null));
  expect([all.requests, all.clientErrors]).toEqual([1_100, 1_000]);
  const own = new Set(["GET:/a"]);
  const scoped = sumBuckets(await loadTraffic(models, range, "hour", own));
  expect([scoped.requests, scoped.clientErrors]).toEqual([100, 0]);
});

it.each([
  ["every route", null, [1_100, 1_000]],
  ["one route", new Set(["GET:/a"]), [100, 0]],
])("count in the 30-day chart of the logs of %s", async (_, keys, expected) => {
  const logs = new FakeLogs(rowsOver(25 * MS_PER_DAY));
  const query = { preset: "last-30-days" };
  const chart = await getLiveTraffic(logs, keys, query, NOW);
  expect([chart.total, chart.clientErrors]).toEqual(expected);
});

it("are counted by the store without their paths", async () => {
  const asked: [EventSelection, EventAggregateRequest][] = [];
  ImplementInterface(
    { aggregate: internal.aggregate },
    {
      aggregate: async (
        selection: EventSelection,
        request: EventAggregateRequest,
      ) => {
        asked.push([selection, request]);
        return [{ minute: NOW, statusCode: 404, requests: asked.length }];
      },
    },
  );
  const counts = await requestLogs.statusCounts({});
  const grouped = asked.map(([{ filter }, { groups }]) => ({
    routeId: filter.find((each) => "field" in each && each.field === "routeId"),
    byPath: groups.some(({ as }) => as === "uri"),
  }));
  expect(grouped).toEqual([
    { routeId: { field: "routeId", op: "ne", value: null }, byPath: true },
    { routeId: { field: "routeId", op: "eq", value: null }, byPath: false },
  ]);
  expect(counts.map(({ isStray, requests }) => [isStray, requests])).toEqual([
    [undefined, 1],
    [true, 2],
  ]);
});

it("keep no long path in memory, but on a 5xx, which the journal names", async () => {
  const long = `/${"x".repeat(1_000)}`;
  const call = { timestamp: NOW, method: "GET", source: null };
  serveEvents([
    { ...call, _id: "1", uri: "/.env", statusCode: 404 },
    { ...call, _id: "2", uri: long, statusCode: 404 },
    { ...call, _id: "3", uri: long, statusCode: 500 },
    { ...call, _id: "4", uri: long, statusCode: 404, routeId: "7" },
  ]);
  const samples = await requestLogs.samples({});
  expect(samples.map(({ uri, isStray }) => [uri, isStray])).toEqual([
    ["/.env", true],
    ["", true],
    [long, true],
    [long, false],
  ]);
});
