import { beforeEach, describe, expect, it } from "vitest";
import type { RequestLogSample } from "@/db/models/request_log.model";
import { STATUS_CLASS_RANGES } from "@/db/models/request_log.status";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { logsLink, overviewLink, requestLink } from "@/services/links";
import { getSlowestRoutes, getStatusClasses } from "@/services/overview-lists";
import { filtersFromQuery } from "@/services/request-log/list";
import { routeTopErrors } from "@/services/route-errors";
import { forgetRecentScan } from "@/services/traffic";
import { pinnedNow, resolveWindow } from "@/services/window";
import { MS_PER_HOUR } from "@/types";

function query(link: string) {
  return new URL(link, "http://console.local").searchParams;
}

describe("logsLink", () => {
  it("opens a narrowing link on the All tab, which the table mounts on", () => {
    expect(query(logsLink({ route: "GET /a" })).get("requests.tab")).toBe(
      "all",
    );
    expect(query(logsLink({ path: "/a/1" })).get("requests.tab")).toBe("all");
    expect(
      query(
        logsLink({ range: { from: new Date(0), to: new Date(60_000) } }),
      ).get("requests.tab"),
    ).toBe("all");
  });

  it("keeps the tab a link names, and names none for the whole log", () => {
    expect(
      query(logsLink({ route: "GET /a", tab: "5xx" })).get("requests.tab"),
    ).toBe("5xx");
    expect(query(logsLink({ period: "last-24h" })).has("requests.tab")).toBe(
      false,
    );
    expect(logsLink()).toBe("/modules/api/logs");
  });

  it("writes a range as a linked filter, the period kept", () => {
    const link = query(
      logsLink({
        period: "last-24h",
        range: { from: new Date(0), to: new Date(60_000) },
      }),
    );
    expect(link.get("since")).toBe("1970-01-01T00:00:00.000Z");
    expect(link.get("until")).toBe("1970-01-01T00:01:00.000Z");
    expect(link.get("api.period")).toBe("last-24h");
  });
});

describe("the links the automation nodes hand on", () => {
  it("opens a request in the logs' drawer by its log id", () => {
    expect(requestLink("a b")).toBe("/modules/api/logs?record=a+b");
  });

  it("opens the Overview on a period", () => {
    expect(overviewLink()).toBe("/modules/api/overview");
  });
});

describe("a figure of the console", () => {
  const now = pinnedNow();
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const range = { from: ago(3 * MS_PER_HOUR), to: ago(MS_PER_HOUR) };
  const call = (statusCode: number): RequestLogSample => ({
    timestamp: ago(2 * MS_PER_HOUR),
    method: "GET",
    uri: "/a",
    statusCode,
    responseTimeMs: 40,
  });
  const failure = { status: 500, message: null, count: 1 };
  const errorGroups = async () => [
    { ...failure, first: ago(2 * MS_PER_HOUR), last: ago(2 * MS_PER_HOUR) },
  ];

  function modelsOf(statuses: number[]) {
    const rows = statuses.map(call);
    return {
      logs: { samples: async () => rows, errorGroups },
      stats: { getAll: async () => [] },
    };
  }

  async function linksOver(window: ReturnType<typeof resolveWindow>) {
    const models = modelsOf([200, 500]);
    const route = { method: "GET", path: "/a" };
    const lists = await Promise.all([
      getStatusClasses(models, window, null),
      getSlowestRoutes(models, window, null),
      routeTopErrors(models, route, window, "GET /a"),
    ]);
    return lists.flatMap(({ items }) => items.map(({ to }) => query(to ?? "")));
  }

  beforeEach(() => {
    clearAggregateCache();
    forgetRecentScan();
  });

  it("links to the custom range it was computed over", async () => {
    const bounds = {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
    };
    const links = await linksOver(resolveWindow(bounds, "last-24h", now));
    expect(links).toHaveLength(5);
    for (const link of links) {
      expect
        .soft({ from: link.get("api.from"), to: link.get("api.to") })
        .toEqual(bounds);
      expect.soft(link.has("api.period")).toBe(false);
    }
  });

  it("links to the preset it follows, which keeps rolling", async () => {
    const preset = resolveWindow({ preset: "last-7-days" }, "last-24h", now);
    for (const link of await linksOver(preset)) {
      expect.soft(link.get("api.period")).toBe("last-7-days");
      expect.soft(link.has("api.from")).toBe(false);
    }
  });

  it("links each status class to the statuses it counts, a 3xx with the 2xx", async () => {
    const statuses = [200, 204, 302, 304, 404, 499, 500, 503];
    const window = resolveWindow({ preset: "last-24h" }, "last-24h", now);
    const { items } = await getStatusClasses(modelsOf(statuses), window, null);
    const listed = items.map(({ statusClass, to }) => {
      const link = query(to ?? "");
      const { statusClass: tab, statusMax = Infinity } = filtersFromQuery({
        filter_statusClass: `is:${link.get("requests.tab")}`,
        filter_statusMax: `is:${link.get("statusMax") ?? ""}`,
      });
      const { min, max = Infinity } = tab
        ? STATUS_CLASS_RANGES[tab]
        : { min: 0 };
      return [
        statusClass,
        statuses.filter(
          (status) => status >= min && status < max && status <= statusMax,
        ),
      ];
    });
    expect(listed).toEqual([
      ["2xx", [200, 204, 302, 304]],
      ["4xx", [404, 499]],
      ["5xx", [500, 503]],
    ]);
    expect(items.map(({ value }) => value)).toEqual([4, 2, 2]);
  });
});
