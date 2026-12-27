import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestLogs, RouteStatisticsModel } from "@/db";
import { clearAggregateCache } from "@/services/aggregate-cache";
import {
  getStatusBreakdown,
  getSummaryKpis,
} from "@/services/statistics-aggregate";
import { emptyHistogram } from "@/services/statistics-utils";
import { forgetRecentScan } from "@/services/traffic";
import type { DayStatistics } from "@/types";
import { serveEvents } from "./helpers/events";

/** A day of 10 calls, 3 of them answered with a 4xx. */
function busyDay(day: Date): DayStatistics {
  return {
    day: day.getTime(),
    requestsCount: 10,
    averageResponseTime: 1,
    minResponseTime: 1,
    maxResponseTime: 1,
    totalResponseTime: 10,
    clientErrorsCount: 3,
    serverErrorsCount: 0,
    timedRequestsCount: 10,
    latencyHistogram: emptyHistogram(),
  };
}

describe("the days counted after the clocks went back, on 25 October 2026", () => {
  const stats = new RouteStatisticsModel();

  beforeEach(() => {
    vi.stubEnv("TZ", "Europe/Brussels");
    const days = [20, 21, 22, 23, 24, 25, 26].map((day) =>
      busyDay(new Date(2026, 9, day)),
    );
    vi.spyOn(stats, "getAll").mockResolvedValue([
      { method: "GET", uri: "/orders", statistics: days },
    ]);
    vi.useFakeTimers({ now: new Date(2026, 9, 26, 12) });
    clearAggregateCache();
    forgetRecentScan();
    serveEvents();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("hold yesterday's errors with today's", async () => {
    const { errors24h } = await getSummaryKpis({ logs: requestLogs, stats }, 1);
    expect(errors24h).toBe(6);
  });

  it("are as many as asked", async () => {
    const totals = await Promise.all(
      [1, 2, 7].map((days) => getStatusBreakdown(stats, days)),
    );
    expect(totals.map(({ total }) => total)).toEqual([10, 20, 70]);
  });
});
