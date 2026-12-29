import type {
  Component,
  ComponentInfoSerialized,
} from "@antelopejs/interface-dms/component";
import { describe, expect, it } from "vitest";
import { isObject } from "@/guards";
import { RoutesPage, thresholdLabel } from "@/pages/routes";

/** The block under `ids`, child by child. */
function blockAt(
  root: ComponentInfoSerialized,
  ids: string[],
): ComponentInfoSerialized {
  return ids.reduce((node, id) => {
    const child = node.children?.find((entry) => entry.id === id);
    if (!child) throw new Error(`no child ${id} under ${node.componentName}`);
    return child.component;
  }, root);
}

describe("RoutesPage", () => {
  it("holds the toolbar of the monitoring pages: scope, live, period", () => {
    const toolbar = RoutesPage.toolbar.serializeSync();
    expect(toolbar.componentName).toBe("dms-page-toolbar-block");
    expect(
      toolbar.children?.map(({ id, component }) => [
        id,
        component.componentName,
      ]),
    ).toEqual([
      ["scope", "DmsApiScopeChip"],
      ["live", "dms-live-toggle-block"],
      ["period", "dms-period-selector"],
    ]);
  });

  it("offers the period before or no comparison, as a menu", () => {
    const period = blockAt(RoutesPage.toolbar.serializeSync(), ["period"]);
    expect(period.options).toMatchObject({
      id: "api",
      comparisons: ["previous-period", "none"],
      defaultComparison: "previous-period",
      comparisonControl: "menu",
    });
  });

  it("guards the Statistics tab with one empty state while the route has no call", () => {
    const guard = blockAt(RoutesPage.explorer.serializeSync(), [
      "tabs",
      "statistics",
    ]);
    expect(guard.componentName).toBe("dms-guard-block");
    expect(guard.options).toMatchObject({
      fetchUrl:
        "/api/monitoring/routes/statistics/activity?route={{query.route}}",
      periodScope: "api",
      when: "empty",
      field: "calls",
      fallback: { title: "$api.routes.statistics.idle_title" },
    });
    expect(guard.children?.map(({ id }) => id)).toEqual(["grid"]);
  });

  it("keeps the slow threshold within the response time axis, p95 apart", async () => {
    const path = ["tabs", "statistics", "grid", "charts", "latency", "chart"];
    const { options } = blockAt(RoutesPage.explorer.serializeSync(), path);
    expect(options).toMatchObject({
      autoYRange: {},
      color: ["info", "neutral", "secondary"],
      rawOptions: [{ key: "markers" }],
    });
    let current: Component<unknown> = RoutesPage.explorer;
    for (const id of path) {
      const info = await current.componentInfo;
      const child = info.children?.find((entry) => entry.id === id);
      if (!child) throw new Error(`no child ${id}`);
      current = child.component;
    }
    const filtered: unknown = await current.onFilterCallback?.(
      new Set(),
      {},
      "",
      { user: undefined, tenantId: "" },
    );
    expect(filtered).toMatchObject({
      annotations: [
        expect.objectContaining({
          y: 1000,
          label: "≥ 1 s",
          dashed: true,
        }),
      ],
    });
  });

  it("shows the latency's delta against the comparison, slower as worse, in whole milliseconds", () => {
    const { options } = blockAt(RoutesPage.explorer.serializeSync(), [
      "tabs",
      "statistics",
      "grid",
      "charts",
      "latency",
    ]);
    expect(options).toMatchObject({
      invert: true,
      valueFormat: "number",
      valuePrecision: 0,
    });
  });

  it("names the series of its charts with the DMS series legend", () => {
    for (const chart of ["status", "latency"]) {
      const { options } = blockAt(RoutesPage.explorer.serializeSync(), [
        "tabs",
        "statistics",
        "grid",
        "charts",
        chart,
      ]);
      expect(options).toMatchObject({ showSeriesLegend: true });
    }
  });
});

describe("thresholdLabel", () => {
  it("writes the threshold the way the console's filters do", () => {
    expect(thresholdLabel(800)).toBe("800 ms");
    expect(thresholdLabel(1000)).toBe("1 s");
    expect(thresholdLabel(1500)).toBe("1.5 s");
    expect(thresholdLabel(2250)).toBe("2.25 s");
  });
});

describe("RoutesPage live mode", () => {
  const explorer = RoutesPage.explorer.serializeSync();
  const topicOf = (ids: string[]) => {
    const { options } = blockAt(explorer, ids);
    if (!isObject(options)) throw new Error(`no options at ${ids.join(".")}`);
    return "realtimeTopic" in options ? options.realtimeTopic : undefined;
  };
  const statistics = ["tabs", "statistics"];
  const grid = [...statistics, "grid"];

  it("reads every block of the route's figures again on the live feed", () => {
    for (const ids of [
      ["tree"],
      ["header"],
      statistics,
      [...grid, "summary", "summary"],
      [...grid, "charts", "status"],
      [...grid, "charts", "latency"],
      [...grid, "detail", "errors"],
      [...grid, "recent", "requests", "table"],
    ]) {
      expect(topicOf(ids), ids.join(".")).toBe("api:monitor:requests");
    }
  });

  it("holds the recent requests while paused, counting what it missed", () => {
    expect(
      blockAt(explorer, [...grid, "recent", "requests", "table"]).options,
    ).toMatchObject({
      liveHold: { missedLabel: "$api.live_mode.new_requests" },
    });
  });

  it("leaves the contract and the tester still: they do not follow the feed", () => {
    expect(topicOf(["tabs", "documentation"])).toBeUndefined();
    expect(topicOf(["tabs", "tester"])).toBeUndefined();
  });
});
