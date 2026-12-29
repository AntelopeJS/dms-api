import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  RequestLogFilters,
  RequestLogSample,
} from "@/db/models/request_log.model";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { getAttention } from "@/services/attention";
import { isObject, isString } from "@/guards";
import { forgetRecentScan } from "@/services/traffic";
import { pinnedNow } from "@/services/window";
import { MS_PER_MINUTE } from "@/types";
import {
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

/** A whole minute, so the 15-minute window is exactly the last 15 minutes. */
const NOW = new Date(
  Math.floor(pinnedNow().getTime() / MS_PER_MINUTE) * MS_PER_MINUTE,
);

function call(
  minutesAgo: number,
  statusCode = 200,
  uri = "/orders",
): RequestLogSample {
  return {
    timestamp: new Date(NOW.getTime() - minutesAgo * MS_PER_MINUTE),
    method: "POST",
    uri,
    statusCode,
    responseTimeMs: 40,
  };
}

function modelsOf(rows: RequestLogSample[]) {
  return {
    logs: {
      samples: async ({ since, until }: RequestLogFilters) =>
        rows.filter(
          (row) =>
            (!since || row.timestamp >= since) &&
            (!until || row.timestamp < until),
        ),
    },
  };
}

beforeEach(() => {
  clearAggregateCache();
  forgetRecentScan();
});

afterEach(unregisterRoutes);

/** The line under a listed route: the composed text after its state. */
function detailOf(item: { meta?: unknown[] } | undefined) {
  return item?.meta?.find(
    (entry) =>
      isObject(entry) &&
      "key" in entry &&
      isString(entry.key) &&
      /_(detail|last)$/.test(entry.key),
  );
}

describe("getAttention", () => {
  it("gives a failing route's rate over the window its state was judged on", async () => {
    const rows = [
      ...Array.from({ length: 1400 }, (_, index) => call(15.5 + index)),
      ...Array.from({ length: 57 }, (_, index) => call(0.1 + index * 0.25)),
      call(2, 500),
      call(4, 500),
      call(6, 500),
    ];
    const { items } = await getAttention(modelsOf(rows), null, 8, NOW);
    const [route] = items;
    expect(
      route?.meta,
      "A busy day with a few 5xx, under 1 % over 24 h; 3 of the last 15 minutes' 60 calls fail.",
    ).toContain("$api.overview.attention.failing");
    expect(
      detailOf(route),
      "The feed says it in the reader's language: rate, window and calls.",
    ).toEqual({
      key: "api.overview.attention.window_detail",
      params: {
        calls: { type: "count", value: 60 },
        rate: { type: "number", value: 0.05, format: "percent" },
        minutes: { type: "number", value: 15 },
        serverErrors: { type: "number", value: 3 },
      },
    });
    expect(
      route?.detail,
      "Its top error on the feed's third line, not among the details.",
    ).toEqual({
      key: "api.overview.attention.top_status",
      params: { status: "500", count: { type: "number", value: 3 } },
    });
    expect(route?.meta).not.toContainEqual(route?.detail);
  });

  it("gives a recovered route its last 5xx, the burst left behind", async () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, index) => call(20 + index * 0.02, 500)),
      call(10),
      call(3),
    ];
    const { items } = await getAttention(modelsOf(rows), null, 8, NOW);
    const [route] = items;
    expect(
      route?.meta,
      "A burst of 5xx on a route called rarely, 20 minutes ago, then calm.",
    ).toContain("$api.overview.attention.recovered");
    const last = new Date(NOW.getTime() - 20 * MS_PER_MINUTE).toISOString();
    expect(detailOf(route)).toMatchObject({
      key: "api.overview.attention.recovered_detail",
      params: { last: { type: "relative", value: last } },
    });
  });

  it("puts the registered routes first and marks the stray paths", async () => {
    registerRoutes(routeHandler("post", "/orders"));
    const rows = [
      ...Array.from({ length: 30 }, (_, index) =>
        call(index * 0.3, 500, "/.env"),
      ),
      ...Array.from({ length: 30 }, (_, index) => call(index * 0.3, 404)),
    ];
    const { items, count } = await getAttention(modelsOf(rows), null, 1, NOW);
    expect(
      count,
      "A stray path failing outright, a registered route with 4xx only: the route keeps its place within the cap.",
    ).toBe(2);
    expect(
      items.map(({ title, meta }) => ({
        title,
        stray: meta?.includes("$api.overview.attention.stray") ?? false,
      })),
    ).toEqual([{ title: "POST /orders", stray: false }]);
    const all = await getAttention(modelsOf(rows), null, 8, NOW);
    expect(
      all.items.map(
        ({ meta }) => meta?.includes("$api.overview.attention.stray") ?? false,
      ),
    ).toEqual([false, true]);
  });

  it("does not date a route slow now, or answering 4xx, from an incident that is over", async () => {
    const burst = (uri: string) =>
      Array.from({ length: 30 }, (_, index) => call(600 + index, 500, uri));
    const rows = [
      ...burst("/slow"),
      ...burst("/refused"),
      ...Array.from({ length: 60 }, (_, index) => ({
        ...call(index, 200, "/slow"),
        responseTimeMs: 60_000,
      })),
      ...Array.from({ length: 60 }, (_, index) => call(index, 404, "/refused")),
    ];
    const { items } = await getAttention(modelsOf(rows), null, 8, NOW);
    expect(
      items.map(({ meta, date }) => ({
        state: meta?.find((entry) => isString(entry)),
        date,
      })),
    ).toEqual([
      { state: "$api.overview.attention.stray", date: undefined },
      { state: "$api.overview.attention.stray", date: undefined },
    ]);
    expect(items.map(({ meta }) => meta?.[1])).toEqual([
      "$api.overview.attention.slow",
      "$api.overview.attention.client_errors",
    ]);
  });
});

it("carries every row fact in the ActivityFeed contract fields", async () => {
  registerRoutes(routeHandler("post", "/orders"));
  const rows = [
    ...Array.from({ length: 30 }, (_, index) => call(0.5 + index * 0.1, 500)),
    ...Array.from({ length: 30 }, (_, index) =>
      call(0.5 + index * 0.1, 404, "/.env"),
    ),
  ];
  const payload = await getAttention(modelsOf(rows), null, 8, NOW);
  expect(payload.count).toBe(2);
  expect(payload.items[0]).toMatchObject({
    id: "POST:/orders",
    icon: "i-ph-x-circle",
    tone: "error",
    title: "POST /orders",
    detail: {
      key: "api.overview.attention.top_status",
      params: { status: "500", count: { type: "number", value: 30 } },
    },
  });
  expect(payload.items[0]?.meta?.[0]).toBe("$api.overview.attention.failing");
  expect(detailOf(payload.items[0])).toMatchObject({
    key: "api.overview.attention.window_detail",
    params: {
      calls: { type: "count", value: 30 },
      serverErrors: { type: "number", value: 30 },
    },
  });
  expect(payload.items[1]).toMatchObject({
    id: "POST:/.env",
    icon: "i-ph-warning",
    tone: "warning",
    title: "POST /.env",
  });
  expect(payload.items[1]?.meta?.slice(0, 2)).toEqual([
    "$api.overview.attention.stray",
    "$api.overview.attention.client_errors",
  ]);
  expect(detailOf(payload.items[1])).toMatchObject({
    key: "api.overview.attention.client_errors_detail",
  });
});
