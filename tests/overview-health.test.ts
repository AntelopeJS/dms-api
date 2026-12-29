import { ImplementInterface } from "@antelopejs/interface-core";
import { ListModules } from "@antelopejs/interface-core/modules";
import { internal, type ModuleInfo } from "@antelopejs/interface-dms/page";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/pages/module";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { getHealth, overviewModels } from "@/services/overview";
import { loadSettings } from "@/services/settings";
import { forgetRecentScan } from "@/services/traffic";
import { answered } from "./helpers/capture";
import { serveTable } from "./helpers/database";
import { serveEvents } from "./helpers/events";

const modules: ModuleInfo[] = [];

ImplementInterface(
  { internal: { RegisterModule: internal.RegisterModule } },
  {
    internal: {
      RegisterModule: {
        register: (info: ModuleInfo) => {
          modules.push(info);
        },
        unregister: () => undefined,
      },
    },
  },
);
ImplementInterface({ ListModules }, { ListModules: () => Promise.resolve([]) });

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

  expect(everything).toMatchObject({
    verdict: "down",
    calls: { value: 60 },
    serverErrors: 30,
    failingRoutes: 1,
    metrics: { requests: 60, serverErrorRate: 50 },
    ruleWindows: {
      down: { requests: 60, serverErrors: 30, serverErrorRate: 50 },
    },
  });
  expect(invoices).toMatchObject({
    verdict: "operational",
    calls: { value: 30 },
    routes: { value: 1, needingAttention: 0 },
  });
  expect(nothing).toMatchObject({ verdict: "idle", firstRun: false });
});

it.each([
  { failing: 30, status: "attention", tone: "error" },
  { failing: 3, status: "attention", tone: "warning" },
  { failing: 0, status: "live", tone: "success" },
])(
  "says $tone on the module tile when $failing of 30 routes called once answered 500",
  async ({ failing, status, tone }) => {
    await loadSettings({
      getSingleton: () =>
        Promise.resolve({
          _id: "settings",
          scope: "all",
          statisticsLifetime: null,
          requestLogRetention: null,
          requestSlownessThreshold: null,
          requestLogMaxBodySize: null,
          requestLogCaptureHeaders: null,
          updatedAt: new Date(),
        }),
    });
    serveEvents();
    for (let index = 0; index < 30; index += 1) {
      answered(`/api/reports/${index}`, index < failing ? 500 : 200);
    }
    await vi.advanceTimersByTimeAsync(10_000);

    const [tile] = modules;
    const reader = { user: undefined, tenantId: "t1" };
    expect(await tile?.status?.(reader)).toBe(status);
    expect((await tile?.readout?.(reader))?.[0]?.tone).toBe(tone);
  },
);
