import { afterEach, describe, expect, it, vi } from "vitest";
import { GetMetadata } from "@antelopejs/interface-core";
import type { ComponentInfoSerialized } from "@antelopejs/interface-dms/component";
import { PageMetadata } from "@antelopejs/interface-dms/page";
import { OverviewPage } from "@/pages/overview";
import { RoutesPage } from "@/pages/routes";
import { WINDOW_PRESETS } from "@/services/window";
import { resolvePresetRange } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/composables/period/presetResolvers";
import { liveIntervalMs } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-ui/app/build/composables/live/liveCadence";

function child(
  parent: ComponentInfoSerialized,
  id: string,
): ComponentInfoSerialized {
  const found = parent.children?.find((entry) => entry.id === id);
  if (!found) throw new Error(`no child ${id}`);
  return found.component;
}

describe("OverviewPage", () => {
  const toolbar = OverviewPage.toolbar.serializeSync();
  const dashboard = OverviewPage.dashboard.serializeSync();

  it("holds the toolbar of the monitoring pages, with the Beta badge", () => {
    expect(toolbar.componentName).toBe("dms-page-toolbar-block");
    expect(
      toolbar.children?.map((entry) => [
        entry.id,
        entry.component.componentName,
      ]),
    ).toEqual([
      ["scope", "DmsApiScopeChip"],
      ["beta", "DmsApiBetaBadge"],
      ["live", "dms-live-toggle-block"],
      ["period", "dms-period-selector"],
    ]);
  });

  it("keeps its period in the URL with the DMS selector, against the one before", () => {
    expect(child(toolbar, "period").options).toMatchObject({
      id: "api",
      variant: "segmented",
      presets: ["last-hour", "last-24h", "last-7-days", "last-30-days"],
      defaultPreset: "last-24h",
      comparisons: ["previous-period", "none"],
      defaultComparison: "previous-period",
      comparisonControl: "menu",
    });
  });

  it("leads with the health hero, read from the overview's health route", () => {
    const health = OverviewPage.health.serializeSync();
    expect(health.componentName).toBe("DmsApiHealthHero");
    expect(health.options).toMatchObject({
      fetchUrl: "/api/monitoring/overview/health",
    });
  });

  it("lists what needs a look and the top routes with DMS blocks", () => {
    const row = child(dashboard, "health");
    expect(child(row, "attention").componentName).toMatch(/activity-feed/);
    expect(child(row, "slowest").componentName).toMatch(/top-list/);
    expect(child(child(dashboard, "traffic"), "classes").componentName).toMatch(
      /top-list/,
    );
  });

  it("writes the slowest routes in ms and dates the routes to check", () => {
    const row = child(dashboard, "health");
    expect(child(row, "slowest").options).toMatchObject({
      valueFormat: "number",
      valueSuffix: " ms",
    });
    expect(child(row, "attention").options).toMatchObject({
      badge: "$api.overview.attention.badge",
    });
  });

  it("keeps the first row one height while what needs a look loads", () => {
    expect(
      child(child(dashboard, "health"), "attention").options,
      "The routes to check fill their cell and scroll inside it: their wrapped rows, taller than the skeleton's, never grow the row.",
    ).toMatchObject({
      wrap: true,
      fillHeight: true,
      skeletonCount: 5,
      visibleItems: 5,
    });
  });

  it("follows the live feed, which the page's Direct / Pause holds", () => {
    const info = GetMetadata(OverviewPage, PageMetadata).pageInfo;
    expect(
      info?.live,
      "One Direct / Pause choice for the module's pages, slower over a week.",
    ).toEqual({
      maxRate: 10,
      slowRateAfter: { period: "6d", maxRate: 60 },
      rememberKey: "api",
    });
    for (const [row, id] of [
      ["health", "attention"],
      ["recent", "activity"],
    ] as const) {
      const block = child(child(dashboard, row), id);
      expect(block.options).toHaveProperty(
        "realtimeTopic",
        "api:monitor:requests",
      );
    }
    const table = child(child(child(dashboard, "recent"), "requests"), "table");
    expect(table.options).toMatchObject({
      realtimeTopic: "api:monitor:requests",
      liveHold: { whileRowOpen: true },
    });
  });
});

describe("the pace of a live page, as the DMS reads its live option", () => {
  afterEach(() => vi.unstubAllEnvs());

  function secondsBetweenReads(
    page: typeof OverviewPage | typeof RoutesPage,
    range: { from: Date; to: Date } | null,
  ): number {
    const live = GetMetadata(page, PageMetadata).pageInfo?.live;
    if (!live || !range) throw new Error("no live option or no range");
    return (
      liveIntervalMs(live, range.to.getTime() - range.from.getTime()) / 1000
    );
  }

  const calendarDays = (first: string, last: string) => ({
    from: new Date(`${first}T00:00:00.000`),
    to: new Date(`${last}T23:59:59.999`),
  });

  it("reads once a minute over 7D and 30D only, whatever the clocks do that week (fails when the slow rate starts at 7 days or at 167 hours)", () => {
    vi.stubEnv("TZ", "Europe/Paris");
    const ordinaryWeek = "2026-12-28T10:00:00";
    const clocksForward = "2026-03-31T10:00:00";
    const clocksBack = "2026-10-27T10:00:00";
    for (const now of [ordinaryWeek, clocksForward, clocksBack]) {
      const at = new Date(now);
      const paces = (page: typeof OverviewPage | typeof RoutesPage) =>
        WINDOW_PRESETS.map((preset) =>
          secondsBetweenReads(
            page,
            resolvePresetRange(preset, at, { from: at, to: at }),
          ),
        );
      expect
        .soft(paces(OverviewPage), `Overview, ${now}`)
        .toEqual([10, 10, 60, 60]);
      expect
        .soft(paces(RoutesPage), `Routes, ${now}`)
        .toEqual([15, 15, 60, 60]);
    }
  });

  it("reads a range of seven calendar days once a minute, one of six at the page's pace (fails when the slow rate starts at 5 days)", () => {
    vi.stubEnv("TZ", "UTC");
    expect(
      secondsBetweenReads(
        OverviewPage,
        calendarDays("2026-12-22", "2026-12-28"),
      ),
    ).toBe(60);
    expect(
      secondsBetweenReads(
        OverviewPage,
        calendarDays("2026-12-23", "2026-12-28"),
      ),
    ).toBe(10);
  });
});
