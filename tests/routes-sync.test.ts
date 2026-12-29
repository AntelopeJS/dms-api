import { getRegisteredRoutes } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import {
  GetModuleInfo,
  ListModules,
  type ModuleInfo,
} from "@antelopejs/interface-core/modules";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeepPartial } from "@antelopejs/interface-database-decorators";
import { routeStatistics } from "@/db";
import type { Route } from "@/db/tables/routes.table";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { routeStates } from "@/services/route-state";
import {
  backdateRoutes,
  ensureRoutesSynced,
  type RoutesStore,
  type StatisticsSource,
  syncRoutes,
} from "@/services/routes-sync";
import { isString } from "@/guards";
import { emptyHistogram } from "@/services/statistics-utils";
import { forgetRecentScan } from "@/services/traffic";
import type { DayStatistics } from "@/types";
import { serveEvents } from "./helpers/events";
import {
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

/** The shop module, loaded from the project itself. */
const SHOP_MODULE: ModuleInfo = {
  source: { type: "local" },
  config: {},
  importOverrides: {},
  disabledExports: [],
  status: "active",
  localPath: "/shop",
};

ImplementInterface(
  { ListModules, GetModuleInfo },
  {
    ListModules: () => Promise.resolve(["shop"]),
    GetModuleInfo: () => Promise.resolve(SHOP_MODULE),
  },
);

afterEach(unregisterRoutes);

/** A route of the shop module, as `getRegisteredRoutes` lists it. */
function shopRoute(
  id: string,
  method: string,
  location: string,
): ReturnType<typeof getRegisteredRoutes>[number] {
  return {
    id,
    method,
    location,
    callbackName: "handle",
    parameters: [],
    properties: {},
    module: "shop",
  };
}

/** The routes the shop module registers, as the sync takes them. */
const SHOP_ROUTES = [
  shopRoute("0", "get", "/api/orders/"),
  shopRoute("1", "post", "/api/orders/"),
];

const DAY = 86_400_000;
const NOW = Date.now();

class FakeRoutes implements RoutesStore {
  rows = new Map<string, Route>();
  private next = 0;

  get(id: string) {
    const row = this.rows.get(id);
    return Promise.resolve(row && structuredClone(row));
  }
  getAll() {
    return Promise.resolve(
      [...this.rows.values()].map((row) => structuredClone(row)),
    );
  }
  insert(route: Partial<Route>) {
    const { uri, method, module, own } = route;
    if (
      uri === undefined ||
      method === undefined ||
      module === undefined ||
      own === undefined
    ) {
      throw new Error("The sync inserts complete routes.");
    }
    const _id = route._id ?? `r${this.next++}`;
    if (this.rows.has(_id)) {
      return Promise.reject(new Error("Duplicate key"));
    }
    this.rows.set(_id, {
      _id,
      uri,
      method,
      module,
      own,
      createdAt: new Date(NOW),
      updatedAt: new Date(NOW),
    });
    return Promise.resolve([_id]);
  }
  update(route: string | DeepPartial<Route>) {
    if (isString(route))
      throw new Error("The sync updates a route by its row.");
    const row = route._id ? this.rows.get(route._id) : undefined;
    if (row) {
      if (route.module !== undefined) row.module = route.module;
      if (route.own !== undefined) row.own = route.own;
      if (route.uri !== undefined) row.uri = route.uri;
    }
    return Promise.resolve(1);
  }
  delete(id: string) {
    this.rows.delete(id);
    return Promise.resolve(1);
  }
  setCreatedAt(id: string, createdAt: Date) {
    const row = this.rows.get(id);
    if (row) row.createdAt = createdAt;
    return Promise.resolve();
  }
}

/** A day of one call, all that the sync reads being its `day`. */
function oneCall(day: number): DayStatistics {
  return {
    day,
    requestsCount: 1,
    minResponseTime: 10,
    maxResponseTime: 10,
    totalResponseTime: 10,
    clientErrorsCount: 0,
    serverErrorsCount: 0,
    timedRequestsCount: 1,
    latencyHistogram: emptyHistogram(),
  };
}

function stats(
  rows: Array<{ method: string; uri: string; days: number[] }>,
): StatisticsSource {
  return {
    getAll: () =>
      Promise.resolve(
        rows.map((row) => ({
          method: row.method,
          uri: row.uri,
          statistics: row.days.map(oneCall),
        })),
      ),
  };
}

let routes: FakeRoutes;
/** The fake, as the sync takes it. */
let store: RoutesStore;

beforeEach(() => {
  routes = new FakeRoutes();
  store = routes;
});

describe("syncRoutes", () => {
  it("stores routes under their canonical path", async () => {
    await syncRoutes(store, SHOP_ROUTES);
    expect(
      [...routes.rows.values()].map((r) => `${r.method} ${r.uri}`),
    ).toEqual(["GET /api/orders", "POST /api/orders"]);
  });

  it("writes one row per route when two replicas sync on an empty table", async () => {
    await Promise.all([
      syncRoutes(store, SHOP_ROUTES),
      syncRoutes(store, SHOP_ROUTES),
    ]);
    expect(
      [...routes.rows.values()].map((r) => `${r.method} ${r.uri}`),
    ).toEqual(["GET /api/orders", "POST /api/orders"]);
  });

  it("keeps the row of a route only another instance registers", async () => {
    await syncRoutes(store, SHOP_ROUTES);
    await syncRoutes(store, SHOP_ROUTES.slice(0, 1));
    expect(
      [...routes.rows.values()].map((r) => `${r.method} ${r.uri}`),
    ).toEqual(["GET /api/orders", "POST /api/orders"]);
  });

  it("stores the routes without the middleware registered on them", async () => {
    registerRoutes(
      routeHandler("get", "/api/orders"),
      routeHandler("any", "/api", { mode: "prefix" }),
      routeHandler("any", "/api", { mode: "monitor" }),
    );
    await ensureRoutesSynced(store);
    expect(
      [...routes.rows.values()].map((r) => `${r.method} ${r.uri}`),
    ).toEqual(["GET /api/orders"]);
  });

  it("keeps the lowest id of the rows stored twice for one route", async () => {
    for (const _id of ["b", "a", "c"]) {
      await routes.insert({
        _id,
        uri: "/api/orders",
        method: "GET",
        module: "shop",
        own: false,
        updatedAt: new Date(NOW),
      });
    }
    await syncRoutes(store, SHOP_ROUTES.slice(0, 1));
    expect([...routes.rows.values()].map((r) => [r._id, r.own])).toEqual([
      ["a", true],
    ]);
  });

  it("still reports an insert that failed for another reason", async () => {
    routes.insert = () => Promise.reject(new Error("storage failed"));
    await expect(syncRoutes(store, SHOP_ROUTES)).rejects.toThrow(
      "storage failed",
    );
  });
});

describe("backdateRoutes", () => {
  it("dates a route from its first recorded call", async () => {
    const firstCall = NOW - 60 * DAY;
    await syncRoutes(store, SHOP_ROUTES);
    await backdateRoutes(
      store,
      stats([
        { method: "GET", uri: "/api/orders/", days: [NOW - DAY, firstCall] },
      ]),
    );
    const get = [...routes.rows.values()].find((r) => r.method === "GET");
    const post = [...routes.rows.values()].find((r) => r.method === "POST");
    expect(get?.createdAt.getTime()).toBe(firstCall);
    expect(post?.createdAt.getTime()).toBe(NOW);
  });

  it("reports the earliest day with calls as firstCallAt in routeStates, skipping 0-call days", async () => {
    clearAggregateCache();
    forgetRecentScan();
    serveEvents();
    const zeroDay = NOW - 90 * DAY;
    const firstCall = NOW - 30 * DAY;
    vi.spyOn(routeStatistics, "getAll").mockResolvedValue([
      {
        method: "GET",
        uri: "/api/orders",
        statistics: [
          { ...oneCall(zeroDay), requestsCount: 0 },
          oneCall(NOW - DAY),
          oneCall(firstCall),
        ],
      },
    ]);
    try {
      const states = await routeStates();
      expect(states.of("GET", "/api/orders/").firstCallAt).toBe(
        new Date(firstCall).toISOString(),
      );
      expect(states.of("POST", "/api/orders").firstCallAt).toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("ensureRoutesSynced", () => {
  it("syncs again only when the registered routes changed", async () => {
    registerRoutes(
      routeHandler("get", "/api/orders/"),
      routeHandler("post", "/api/orders/"),
    );
    await syncRoutes(store, getRegisteredRoutes());
    const getAll = vi.spyOn(routes, "getAll");
    await ensureRoutesSynced(store);
    expect(getAll).not.toHaveBeenCalled();

    registerRoutes(routeHandler("get", "/api/customers"));
    await ensureRoutesSynced(store);
    expect([...routes.rows.values()].map((r) => r.uri)).toContain(
      "/api/customers",
    );
  });
});
