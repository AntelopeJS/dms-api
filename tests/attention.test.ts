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
      route?.state,
      "A busy day with a few 5xx, under 1 % over 24 h; 3 of the last 15 minutes' 60 calls fail.",
    ).toBe("failing");
    expect(route?.metrics.serverErrorRate).toBe(0.2);
    expect(route?.stateWindow).toMatchObject({
      minutes: 15,
      requests: 60,
      serverErrors: 3,
      serverErrorRate: 5,
    });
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
      route?.state,
      "A burst of 5xx on a route called rarely, 20 minutes ago, then calm.",
    ).toBe("recovered");
    const last = new Date(NOW.getTime() - 20 * MS_PER_MINUTE).toISOString();
    expect(route?.lastServerError).toBe(last);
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
    expect(items.map(({ route, known }) => ({ route, known }))).toEqual([
      { route: "POST /orders", known: true },
    ]);
    const all = await getAttention(modelsOf(rows), null, 8, NOW);
    expect(all.items.map(({ known }) => known)).toEqual([true, false]);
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
      items.map(({ state, date, incident }) => ({ state, date, incident })),
    ).toEqual([
      { state: "slow", date: undefined, incident: null },
      { state: "client-errors", date: undefined, incident: null },
    ]);
  });
});
