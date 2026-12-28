import {
  Context,
  Controller,
  Get,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { AuthUserWithPermission } from "@antelopejs/interface-dms/guards";
import { getConfig } from "@/config";
import { requestLogs, RouteModel, routeStatistics } from "@/db";
import { normalizeRoutePath } from "@/db/tables/routes_statistics.table";
import { RoutesPage } from "@/pages/routes";
import { apiOrigin } from "@/services/api-origin";
import { routeRef } from "@/services/links";
import {
  isDmsConsoleCall,
  isInternalTraffic,
} from "@/services/request-log/capture";
import {
  type CatalogModels,
  findRoute,
  getRouteDetail,
  listRoutes,
} from "@/services/route-catalog";
import { HEALTH_THRESHOLDS } from "@/services/health-rules";
import { routeTopErrors } from "@/services/route-errors";
import {
  errorRateChart,
  type EmptyChartPayload,
  type LatencyChartPayload,
  latencyChart,
  loadRouteTraffic,
  routeActivity,
  type RouteActivityPayload,
  routeSummary,
  type RouteChartPayload,
  type RouteSummaryPayload,
  type RouteTraffic,
} from "@/services/route-statistics";
import { getScopedRouteKeys, scopeRouteKey } from "@/services/scope";
import { routeStates } from "@/services/route-state";
import { REFUSALS, ensure } from "@/services/refusals";
import { getActiveScope } from "@/services/settings";
import {
  DEFAULT_WINDOW,
  resolveWindow,
  type TimeWindow,
  windowQueryFrom,
} from "@/services/window";

function models(): CatalogModels {
  return {
    logs: requestLogs,
    stats: routeStatistics,
    routes: GetModel(RouteModel),
  };
}

const explorer = RoutesPage.explorer;
/** The Statistics tab: a DMS `Guard`, its blocks on the grid it guards. */
const statisticsTab = ["tabs", "statistics"] as const;
const statistics = [...statisticsTab, "grid"] as const;

function windowOf(context: RequestContext): TimeWindow {
  return resolveWindow(
    windowQueryFrom(context.url.searchParams),
    DEFAULT_WINDOW,
  );
}

/** The route `?route=` names, if the runtime still registers it. */
function routeOf(context: RequestContext) {
  const inspection = findRoute(
    context.url.searchParams.get("route") ?? undefined,
  );
  return inspection
    ? { method: inspection.method.toUpperCase(), path: inspection.location }
    : undefined;
}

function trafficOf(context: RequestContext): Promise<RouteTraffic> {
  return loadRouteTraffic(models(), routeOf(context), windowOf(context));
}

/**
 * The latest call of a route older than the health lookback, the Tester's
 * aside. By the route's method: a HEAD its GET handler served counts.
 */
async function lastCallBefore(method: string, path: string) {
  const { results } = await requestLogs.querySummary({
    routeMethod: method,
    uri: normalizeRoutePath(path),
    apiTrafficOnly: true,
    limit: 1,
  });
  return results[0]?.timestamp.toISOString() ?? null;
}

/**
 * The Routes page's blocks: the tree, then everything about the route the
 * URL names (`?route=METHOD%20/path`). A route is named by its method and
 * path, never by the runtime's route id, which changes on every start. The
 * Statistics blocks follow the page's window; a route's state, in the tree
 * as in the header, is the one the Overview gives it over the last 24 h.
 *
 * @public Registered by its decorators, which the module's import runs; no file names it.
 */
export class RoutesController extends Controller("/api/monitoring/routes") {
  @Get("list")
  async listRoutes(
    @AuthUserWithPermission(explorer.targetChild("tree")) _user: User,
  ) {
    const keys = await getScopedRouteKeys(
      GetModel(RouteModel),
      getActiveScope(),
    );
    const health = await routeStates();
    return {
      routes: listRoutes(keys).map((row) => ({
        ...row,
        ...health.of(row.method, row.path),
      })),
      healthWindowMinutes: HEALTH_THRESHOLDS.lookbackMinutes,
      requestsWindowMinutes: HEALTH_THRESHOLDS.lookbackMinutes,
      healthWindow: health.healthWindow,
      thresholds: HEALTH_THRESHOLDS,
    };
  }

  /**
   * Read by every block of the explorer around the selected route (the
   * header, the tabs, the layout): guarded by the explorer itself.
   */
  @Get("detail")
  async getDetail(
    @AuthUserWithPermission(explorer)
    _user: User,
    @Parameter("route", "query") route: string | true | undefined,
  ) {
    const [detail, health, keys] = await Promise.all([
      route !== true && route
        ? apiOrigin().then((origin) => getRouteDetail(models(), route, origin))
        : undefined,
      routeStates(),
      getScopedRouteKeys(GetModel(RouteModel), getActiveScope()),
    ]);
    ensure(detail, 404, REFUSALS.routeNotFound);
    const { requests, ...state } = health.of(detail.method, detail.path);
    return {
      ...detail,
      ...state,
      lastCallAt:
        state.lastCallAt ?? (await lastCallBefore(detail.method, detail.path)),
      inScope: !keys || keys.has(scopeRouteKey(detail.method, detail.path)),
      /**
       * The console's own routes, and those the DMS console calls by itself,
       * are never logged: no Captured tab for them.
       */
      captured:
        !isInternalTraffic(detail.path) &&
        !isDmsConsoleCall({
          location: detail.path,
          module: detail.module ?? undefined,
        }),
      requests24h: requests,
      healthWindowMinutes: HEALTH_THRESHOLDS.lookbackMinutes,
      healthWindow: health.healthWindow,
      thresholds: HEALTH_THRESHOLDS,
    };
  }

  /**
   * Whether the route was called over the period: the Statistics tab's
   * guard shows its blocks, or one empty state leading to the Tester.
   */
  @Get("statistics/activity")
  async getActivity(
    @AuthUserWithPermission(explorer.targetChild(...statisticsTab))
    _user: User,
    @Context() context: RequestContext,
  ): Promise<RouteActivityPayload> {
    const route = routeOf(context);
    const traffic = await loadRouteTraffic(models(), route, windowOf(context));
    const idle = route && traffic.total.requests === 0;
    return routeActivity(
      traffic,
      route && routeRef(route.method, route.path),
      idle ? await lastCallBefore(route.method, route.path) : null,
    );
  }

  @Get("statistics/summary")
  async getSummary(
    @AuthUserWithPermission(
      explorer.targetChild(...statistics, "summary", "summary"),
    )
    _user: User,
    @Context() context: RequestContext,
  ): Promise<RouteSummaryPayload> {
    return routeSummary(
      await trafficOf(context),
      getConfig().requestSlownessThreshold,
    );
  }

  /** The 4xx and 5xx rates per bucket, in percent. */
  @Get("statistics/status")
  async getStatusChart(
    @AuthUserWithPermission(
      explorer.targetChild(...statistics, "charts", "status"),
    )
    _user: User,
    @Context() context: RequestContext,
  ): Promise<RouteChartPayload | EmptyChartPayload> {
    return errorRateChart(await trafficOf(context));
  }

  @Get("statistics/latency-chart")
  async getLatencyChart(
    @AuthUserWithPermission(
      explorer.targetChild(...statistics, "charts", "latency"),
    )
    _user: User,
    @Context() context: RequestContext,
  ): Promise<LatencyChartPayload | EmptyChartPayload> {
    return latencyChart(await trafficOf(context));
  }

  @Get("statistics/errors")
  async getErrors(
    @AuthUserWithPermission(
      explorer.targetChild(...statistics, "detail", "errors"),
    )
    _user: User,
    @Context() context: RequestContext,
  ) {
    return routeTopErrors(
      models(),
      routeOf(context),
      windowOf(context),
      context.url.searchParams.get("route") ?? "",
    );
  }
}
