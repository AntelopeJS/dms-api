import {
  getRegisteredRouteHandlers,
  type RouteHandler,
} from "@antelopejs/interface-api";
import { GetModuleInfo, ListModules } from "@antelopejs/interface-core/modules";
import {
  type RouteModel,
  routeStatistics,
  type RouteStatisticsModel,
} from "@/db";
import type { Route } from "@/db/tables/routes.table";
import {
  getRouteStatsKey,
  normalizeRouteMethod,
  normalizeRoutePath,
} from "@/db/tables/routes_statistics.table";
import { MONITORING_API_PREFIX } from "@/types";
import { logBackgroundFailure } from "./background";

type RegisteredRoute = Pick<RouteHandler, "method" | "location" | "module">;

/** The routes the API registers, without the middleware that runs on them. */
function listRegisteredRoutes(): RegisteredRoute[] {
  return getRegisteredRouteHandlers()
    .map(({ handler }) => handler)
    .filter((handler) => handler.mode === "handler");
}

/** The routes table, as a sync reads and writes it. */
export type RoutesStore = Pick<
  RouteModel,
  "get" | "getAll" | "insert" | "update" | "delete" | "setCreatedAt"
>;

/** The statistics the first day a route was called is read from. */
export type StatisticsSource = Pick<RouteStatisticsModel, "getAll">;

/** `METHOD:path`, canonical: `/api/orders/` and `/api/orders` are one route. */
function getRouteKey(method: string, uri: string): string {
  return getRouteStatsKey(method, uri);
}

/**
 * Resolve the set of module ids considered "own": modules whose source is the
 * local project rather than a downloaded package. Routes registered by any
 * other module (or with no resolvable module) belong to the `modules` bucket.
 * A module that vanished between the list and its info is not own.
 */
async function getOwnModuleIds(): Promise<Set<string>> {
  const ids = await ListModules();
  const own = new Set<string>();
  await Promise.all(
    ids.map(async (id: string) => {
      try {
        const info = await GetModuleInfo(id);
        if (info.source.type === "local") own.add(id);
      } catch {}
    }),
  );
  return own;
}

/**
 * The modules whose routes are the project's own, as the scope reads them:
 * {@link getOwnModuleIds} without the console's module.
 */
export async function getOwnRouteModules(
  registeredRoutes: RegisteredRoute[] = listRegisteredRoutes(),
): Promise<ReadonlySet<string>> {
  return withoutConsole(await getOwnModuleIds(), registeredRoutes);
}

interface Ownership {
  module: string | null;
  own: boolean;
}

function ownershipOf(
  route: RegisteredRoute,
  ownModules: ReadonlySet<string>,
): Ownership {
  const module = route.module ?? null;
  return { module, own: module !== null && ownModules.has(module) };
}

/**
 * The stored row of each route, and the ids of its duplicates. The row with the
 * lowest id is the one kept, so instances syncing at once delete the same rows.
 */
function splitDuplicates(rows: Route[]) {
  const existingByKey = new Map<string, Route>();
  const duplicateIds: string[] = [];
  for (const row of [...rows].sort((a, b) => (a._id < b._id ? -1 : 1))) {
    const key = getRouteKey(row.method, row.uri);
    if (existingByKey.has(key)) duplicateIds.push(row._id);
    else existingByKey.set(key, row);
  }
  return { existingByKey, duplicateIds };
}

/** Routes that are registered but absent from the DB. */
function computeInserts(
  registeredByKey: Map<string, RegisteredRoute>,
  existingByKey: Map<string, Route>,
  ownModules: ReadonlySet<string>,
  now: Date,
) {
  return [...registeredByKey.entries()]
    .filter(([key]) => !existingByKey.has(key))
    .map(([key, r]) => ({
      _id: key,
      uri: normalizeRoutePath(r.location),
      method: normalizeRouteMethod(r.method),
      ...ownershipOf(r, ownModules),
      createdAt: now,
      updatedAt: now,
    }));
}

/**
 * A new route's row is keyed by the route, so replicas syncing the same routes
 * write one row between them. The one that loses the insert finds the row.
 */
async function insertRoute(
  routesModel: RoutesStore,
  route: ReturnType<typeof computeInserts>[number],
): Promise<void> {
  try {
    await routesModel.insert(route);
  } catch (error) {
    if (!(await routesModel.get(route._id))) throw error;
  }
}

/** Existing rows whose module, or its own/module flag, changed. */
function computeUpdates(
  existingByKey: Map<string, Route>,
  registeredByKey: Map<string, RegisteredRoute>,
  ownModules: ReadonlySet<string>,
): Route[] {
  const routesToUpdate: Route[] = [];
  for (const [key, existing] of existingByKey) {
    const registered = registeredByKey.get(key);
    if (!registered) continue;
    const { module, own } = ownershipOf(registered, ownModules);
    if (existing.module === module && existing.own === own) continue;
    existing.module = module;
    existing.own = own;
    routesToUpdate.push(existing);
  }
  return routesToUpdate;
}

/**
 * The console's own endpoints are module routes, even when the console runs
 * from a local checkout (its playground, a fork): counting them as the
 * project's would make the dashboard watch itself polling.
 */
function withoutConsole(
  localModules: ReadonlySet<string>,
  registeredRoutes: RegisteredRoute[],
): ReadonlySet<string> {
  const consoleModule = registeredRoutes.find((route) =>
    route.location.startsWith(`${MONITORING_API_PREFIX}/`),
  )?.module;
  if (!consoleModule) return localModules;
  return new Set([...localModules].filter((id) => id !== consoleModule));
}

/** The first day each route was called, from its daily statistics. */
async function firstCalls(
  stats: StatisticsSource,
): Promise<Map<string, number>> {
  const first = new Map<string, number>();
  for (const route of await stats.getAll()) {
    const days = route.statistics.map((day) => day.day);
    if (days.length > 0) {
      first.set(getRouteKey(route.method, route.uri), Math.min(...days));
    }
  }
  return first;
}

/**
 * A route row is created when the console first sees the route registered,
 * which may be long after it was first called. Its creation date goes back to
 * its first recorded call, so it never reads "registered today" over weeks of
 * history. Nothing waits for it: the first read of the statistics may count
 * every stored request.
 */
export async function backdateRoutes(
  routesModel: RoutesStore,
  stats: StatisticsSource = routeStatistics,
): Promise<void> {
  try {
    const [routes, first] = await Promise.all([
      routesModel.getAll(),
      firstCalls(stats),
    ]);
    const later = routes.flatMap((route) => {
      const day = first.get(getRouteKey(route.method, route.uri));
      return day !== undefined && (route.createdAt?.getTime() ?? Infinity) > day
        ? [{ id: route._id, day }]
        : [];
    });
    await Promise.all(
      later.map(({ id, day }) => routesModel.setCreatedAt(id, new Date(day))),
    );
  } catch (err) {
    logBackgroundFailure("[dms-api] dating the routes failed:", err);
  }
}

/** Registered routes as a comparable string: what a sync last wrote. */
function signatureOf(registeredRoutes: RegisteredRoute[]): string {
  return registeredRoutes
    .map((r) => `${getRouteKey(r.method, r.location)}@${r.module ?? ""}`)
    .sort()
    .join("\n");
}

let syncedSignature: string | undefined;
let pendingSync: Promise<void> | undefined;

/**
 * Synchronize registered routes with the database: insert the new ones (with
 * their module and own/module flag), update those whose ownership changed, and
 * delete every row but one of a route stored several times.
 * A row whose route this process does not register stays: another instance, on
 * another version of the project, may serve it.
 */
async function runSync(
  routesModel: RoutesStore,
  registeredRoutes: RegisteredRoute[],
): Promise<void> {
  const [existingRoutes, localModules] = await Promise.all([
    routesModel.getAll(),
    getOwnModuleIds(),
  ]);
  const ownModules = withoutConsole(localModules, registeredRoutes);
  const now = new Date();

  const { existingByKey, duplicateIds } = splitDuplicates(existingRoutes);
  const registeredByKey = new Map(
    registeredRoutes.map((r) => [getRouteKey(r.method, r.location), r]),
  );

  const routesToInsert = computeInserts(
    registeredByKey,
    existingByKey,
    ownModules,
    now,
  );
  const routesToUpdate = computeUpdates(
    existingByKey,
    registeredByKey,
    ownModules,
  );

  await Promise.all([
    ...duplicateIds.map((id) => routesModel.delete(id)),
    ...routesToInsert.map((r) => insertRoute(routesModel, r)),
    ...routesToUpdate.map((r) => routesModel.update(r)),
  ]);
  syncedSignature = signatureOf(registeredRoutes);
}

/** Sync the routes table with `registeredRoutes` (see {@link runSync}). */
export function syncRoutes(
  routesModel: RoutesStore,
  registeredRoutes: RegisteredRoute[] = listRegisteredRoutes(),
): Promise<void> {
  const sync = runSync(routesModel, registeredRoutes).finally(() => {
    if (pendingSync === sync) pendingSync = undefined;
  });
  pendingSync = sync;
  return sync;
}

/**
 * Sync the routes table again when the registered routes changed since the
 * last sync: a module reloaded in development, or registered after the
 * console started. The scope is read from that table on every request, so
 * this keeps a new route from being out of scope until the next restart.
 * Concurrent callers share one sync.
 */
export async function ensureRoutesSynced(
  routesModel: RoutesStore,
): Promise<void> {
  if (pendingSync) return pendingSync;
  const registeredRoutes = listRegisteredRoutes();
  if (signatureOf(registeredRoutes) === syncedSignature) return;
  await syncRoutes(routesModel, registeredRoutes);
  void backdateRoutes(routesModel);
}
