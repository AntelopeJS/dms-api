import { GetModel } from "@antelopejs/interface-database-decorators";
import type { ActionType } from "@antelopejs/interface-dms-automation";
import { requestLogs, RouteModel } from "@/db";
import type { Route } from "@/db/tables/routes.table";
import type { RouteInspection } from "@/services/introspection";
import { routeLink } from "@/services/links";
import {
  authOf,
  findRoute,
  listRoutes,
  type RouteRow,
} from "@/services/route-catalog";
import { routeStates } from "@/services/route-state";
import { type RouteScope, scopeRouteKey } from "@/services/scope";
import { MS_PER_DAY } from "@/types";
import { fieldHint, nodeText, titledProperties } from "./i18n";
import {
  HTTP_METHODS,
  nullable,
  objectSchema,
  PATH_PREFIX_INPUT,
} from "./outputs";
import { activeScopeKeys } from "./scope";

interface ListRoutesInput {
  scope?: "active" | RouteScope;
  pathPrefix?: string;
  methods?: string[];
  includeAuth?: boolean;
  limit?: number;
  offset?: number;
}

type ListedRoute = {
  route: string;
  method: string;
  path: string;
  folder: string;
  module: string | null;
  own: boolean | null;
  controller: string | null;
  handler: string;
  state: string;
  requests24h: number;
  lastCallAt: string | null;
  authStatus: string | null;
  authGuards: string[] | null;
  routePath: string;
};

type ListRoutesOutput = {
  routes: ListedRoute[];
  total: number;
  nextOffset: number | null;
};

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const UNAUTHORIZED = 401;
const UNAUTHORIZED_WINDOW_DAYS = 7;

/** The rows an input keeps, in the tree's order. */
export function filterRoutes(
  rows: RouteRow[],
  input: Pick<ListRoutesInput, "pathPrefix" | "methods">,
): RouteRow[] {
  const methods = input.methods?.length
    ? new Set(input.methods.map((method) => method.toUpperCase()))
    : null;
  const prefix = input.pathPrefix?.replace(/\/+$/, "");
  return rows.filter(
    (row) =>
      (!methods || methods.has(row.method)) &&
      (!prefix || row.path === prefix || row.path.startsWith(`${prefix}/`)),
  );
}

async function unauthorizedCounts(): Promise<Map<string, number>> {
  const counts = await requestLogs.statusCounts({
    statusMin: UNAUTHORIZED,
    statusMax: UNAUTHORIZED,
    since: new Date(Date.now() - UNAUTHORIZED_WINDOW_DAYS * MS_PER_DAY),
  });
  const byRoute = new Map<string, number>();
  for (const count of counts) {
    const key = scopeRouteKey(count.method, count.uri);
    byRoute.set(key, (byRoute.get(key) ?? 0) + count.requests);
  }
  return byRoute;
}

/** What the action reads. */
export interface ListRoutesSources {
  scopeKeys: (scope?: RouteScope) => Promise<Set<string> | null>;
  stored: () => Promise<Route[]>;
  states: typeof routeStates;
  unauthorized: () => Promise<Map<string, number>>;
  inspect: (ref: string) => RouteInspection | undefined;
}

const SOURCES: ListRoutesSources = {
  scopeKeys: (scope) => activeScopeKeys(scope),
  stored: () => GetModel(RouteModel).getAll(),
  states: routeStates,
  unauthorized: unauthorizedCounts,
  inspect: findRoute,
};

const NODE = "listRoutes";

const OUTPUT_SCHEMA = objectSchema({
  routes: {
    type: "array",
    items: objectSchema({
      route: { type: "string" },
      method: { type: "string" },
      path: { type: "string" },
      folder: { type: "string" },
      module: nullable("string"),
      own: nullable("boolean"),
      controller: nullable("string"),
      handler: { type: "string" },
      state: {
        type: "string",
        enum: [
          "failing",
          "slow",
          "client-errors",
          "recovered",
          "healthy",
          "idle",
        ],
      },
      requests24h: { type: "integer" },
      lastCallAt: nullable("string", { format: "date-time" }),
      authStatus: nullable("string", {
        enum: ["required", "probable", "unknown", null],
      }),
      authGuards: nullable("array", { items: { type: "string" } }),
      routePath: { type: "string" },
    }),
  },
  total: { type: "integer", description: fieldHint(NODE, "total") },
  nextOffset: nullable("integer"),
});

/** The action, reading through `sources`. */
export function listRoutesActionOf(
  sources: ListRoutesSources = SOURCES,
): ActionType<ListRoutesInput, ListRoutesOutput> {
  return {
    id: "api.list-routes",
    name: nodeText(NODE, "name"),
    description: nodeText(NODE, "description"),
    icon: "i-ph-tree-structure",
    sideEffects: false,
    inputSchema: {
      type: "object",
      properties: titledProperties({
        scope: {
          type: "string",
          enum: ["active", "own", "modules", "all"],
          default: "active",
          description: fieldHint(NODE, "scope"),
        },
        pathPrefix: PATH_PREFIX_INPUT,
        methods: {
          type: "array",
          items: { type: "string", enum: [...HTTP_METHODS] },
          uniqueItems: true,
        },
        includeAuth: {
          type: "boolean",
          default: false,
          description: fieldHint(NODE, "includeAuth"),
        },
        limit: {
          type: "integer",
          default: DEFAULT_LIMIT,
          minimum: 1,
          maximum: MAX_LIMIT,
        },
        offset: { type: "integer", default: 0, minimum: 0 },
      }),
      additionalProperties: false,
    },
    outputSchema: OUTPUT_SCHEMA,
    async execute(input) {
      const keys = await sources.scopeKeys(
        input.scope === "active" ? undefined : input.scope,
      );
      const rows = filterRoutes(listRoutes(keys), input);
      const offset = input.offset ?? 0;
      const limit = Math.min(
        Math.max(input.limit ?? DEFAULT_LIMIT, 1),
        MAX_LIMIT,
      );
      const page = rows.slice(offset, offset + limit);
      const [stored, states, unauthorized] = await Promise.all([
        sources.stored(),
        sources.states(),
        input.includeAuth ? sources.unauthorized() : undefined,
      ]);
      const own = new Map(
        stored.map((route) => [scopeRouteKey(route.method, route.uri), route]),
      );
      const routes = page.map((row): ListedRoute => {
        const key = scopeRouteKey(row.method, row.path);
        const state = states.of(row.method, row.path);
        const inspection = unauthorized ? sources.inspect(row.ref) : undefined;
        const auth = inspection
          ? authOf(inspection, [
              { status: UNAUTHORIZED, count: unauthorized?.get(key) ?? 0 },
            ])
          : undefined;
        return {
          route: row.ref,
          method: row.method,
          path: row.path,
          folder: row.folder,
          module: row.module ?? own.get(key)?.module ?? null,
          own: own.get(key)?.own ?? null,
          controller: row.controller,
          handler: row.handler,
          state: state.state,
          requests24h: state.requests,
          lastCallAt: state.lastCallAt,
          authStatus: auth?.status ?? null,
          authGuards: auth?.guards ?? null,
          routePath: routeLink(row.ref),
        };
      });
      const end = offset + page.length;
      return {
        routes,
        total: rows.length,
        nextOffset: end < rows.length ? end : null,
      };
    },
  };
}

export const listRoutesAction = listRoutesActionOf();
