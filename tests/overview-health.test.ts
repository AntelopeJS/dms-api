import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { getHealth, overviewModels } from "@/services/overview";
import { forgetRecentScan } from "@/services/traffic";
import { answered } from "./helpers/capture";
import { serveTable } from "./helpers/database";
import { serveEvents } from "./helpers/events";

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00.000Z") });
  await serveTable("routes");
  clearAggregateCache();
  forgetRecentScan();
});

afterEach(() => {
  vi.useRealTimers();
});

it("judges each scope on its own requests, asked at the same moment", async () => {
  serveEvents();
  for (let index = 0; index < 30; index += 1) {
    answered("/api/orders", 500);
    answered("/api/invoices", 200);
  }
  await vi.advanceTimersByTimeAsync(10_000);

  const models = overviewModels();
  const [everything, invoices, nothing] = await Promise.all([
    getHealth(models, null, 2),
    getHealth(models, new Set(["GET:/api/invoices"]), 1),
    getHealth(models, new Set(["GET:/api/quotes"]), 1),
  ]);

  expect(everything).toMatchObject({ verdict: "down", calls: { value: 60 } });
  expect(invoices).toMatchObject({
    verdict: "operational",
    calls: { value: 30 },
    routes: { value: 1, needingAttention: 0 },
  });
  expect(nothing).toMatchObject({ verdict: "idle", firstRun: false });
});
