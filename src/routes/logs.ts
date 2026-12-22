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
import { requestLogs, RouteModel, RouteStatisticsModel } from "@/db";
import type { RequestLog } from "@/db/tables/request_log.table";
import { normalizeRoutePath } from "@/db/tables/routes_statistics.table";
import { LogsPage } from "@/pages/logs";
import { OverviewPage } from "@/pages/overview";
import { RoutesPage } from "@/pages/routes";
import { apiOrigin } from "@/services/api-origin";
import { logsLink, routeLink, routeRef, testerLink } from "@/services/links";
import { getMaxLogDays } from "@/services/period";
import { windowQueryFrom } from "@/services/window";
import { canReadLog, type LogTable } from "@/services/request-log/access";
import { getRequestLog, getRouteLatency } from "@/services/request-log/read";
import {
  listRequestLogs,
  type RequestLogListOptions,
  type SourceQuery,
} from "@/services/request-log/list";
import { getScopedRouteKeys } from "@/services/scope";
import { REFUSALS, ensure } from "@/services/refusals";
import { getActiveScope } from "@/services/settings";
import { testerBlock as tester } from "./tester";
import { getLiveTraffic } from "@/services/live";
import { findRoute } from "@/services/route-catalog";

function sourceQuery(context: RequestContext): SourceQuery {
  return Object.fromEntries(context.url.searchParams.entries());
}

async function scopeKeys() {
  return getScopedRouteKeys(GetModel(RouteModel), getActiveScope());
}

async function listOf(
  context: RequestContext,
  query = sourceQuery(context),
  options: RequestLogListOptions = {},
) {
  return listRequestLogs(requestLogs, query, await scopeKeys(), options);
}

/**
 * The Routes page's tables list the requests of the route it selects
 * (`?route=`, a filter of the table), and nothing without one rather than
 * every request of the API.
 */
const ROUTE_TABLE: RequestLogListOptions = {
  requireRoute: true,
};

/** The request logs page: a request named by id or path is found out of scope. */
const LOGS_TABLE: RequestLogListOptions = {
  findOutsideScope: true,
};

/** The request tables outside the request logs page, by their permission. */
const overviewTable = OverviewPage.dashboard.targetChild(
  "recent",
  "requests",
  "table",
);
const routesTable = RoutesPage.explorer.targetChild(
  "tabs",
  "statistics",
  "recent",
  "requests",
  "table",
);

/** The headers and bodies stored of a request, null for a field left empty. */
function capturedOf(log: RequestLog) {
  return {
    requestHeaders: log.requestHeaders,
    requestBody: log.requestBody ?? null,
    requestBodyTruncated: log.requestBodyTruncated,
    /** Null when the body is stored. */
    requestBodyOmitted: log.requestBodyOmitted ?? null,
    /** The whole body's bytes when only its start is stored. */
    requestBodySize: log.requestBodySize ?? null,
    responseHeaders: log.responseHeaders,
    responseBody: log.responseBody ?? null,
    responseBodyTruncated: log.responseBodyTruncated,
    responseBodyOmitted: log.responseBodyOmitted ?? null,
    responseBodySize: log.responseBodySize ?? null,
  };
}

/**
 * One request in full, as its drawer shows it. A request out of reach is a
 * 404, not a 403: it is not told apart from a missing one.
 */
async function logDetail(id: string, table: LogTable) {
  const log = await getRequestLog(requestLogs, id);
  ensure(log, 404, REFUSALS.logNotFound);
  const method = log.routeMethod ?? log.method;
  const ref = routeRef(method, log.uri);
  const route = findRoute(ref);
  const keys = table === "logs" ? null : await scopeKeys();
  ensure(
    canReadLog(table, log, route !== undefined, keys),
    404,
    REFUSALS.logNotFound,
  );
  const slowThresholdMs = getConfig().requestSlownessThreshold;
  return {
    _id: log._id,
    timestamp: log.timestamp,
    method: log.method,
    routeMethod: log.routeMethod ?? null,
    uri: log.uri,
    /**
     * As a listed row has it: the panel's title of a request opened by a
     * link (`?record=`) reads it, the request not being among the rows.
     */
    path: log.rawPath,
    rawPath: log.rawPath,
    statusCode: log.statusCode,
    responseTimeMs: log.responseTimeMs ?? null,
    source: log.source ?? null,
    requestId: log.requestId ?? null,
    ip: log.ip ?? null,
    userAgent: log.userAgent ?? null,
    pathParams: log.pathParams,
    query: log.query,
    ...capturedOf(log),
    redactions: log.redactions,
    error: log.error ?? null,
    route: ref,
    routeRegistered: route !== undefined,
    slowThresholdMs,
    /** What the duration compares to: the route's usual, over its last days. */
    routeLatency: route
      ? await getRouteLatency(
          { stats: GetModel(RouteStatisticsModel), logs: requestLogs },
          { method, uri: log.uri },
          slowThresholdMs,
        )
      : null,
    /** Where the cURL of the panel sends the request: the real API. */
    apiOrigin: await apiOrigin(),
    links: {
      route: route ? routeLink(ref) : null,
      tester: route ? testerLink(ref) : null,
      sameError: log.error?.message
        ? logsLink({ route: ref, error: log.error.message })
        : null,
      /** A path no route answers has no route to list the requests of. */
      sameRoute: route ? logsLink({ route: ref }) : null,
      /**
       * One resource of a route with parameters (`/api/orders/42`); the
       * route itself otherwise, which `sameRoute` already lists.
       */
      samePath:
        normalizeRoutePath(log.rawPath) !== log.uri
          ? logsLink({ path: log.rawPath })
          : null,
    },
  };
}

/**
 * The request tables' route (the request logs page and the Overview's recent
 * requests), the live histogram above the logs, and one request in full for
 * the request drawer.
 *
 * The list answers `{ results, total }`. `?requestId=<id>` finds the request
 * sent with that `x-request-id` (the Tester's "Captured" tab).
 */
export class LogsController extends Controller("/api/monitoring/logs") {
  /**
   * The request logs page's rows, over the period its selector sends
   * (`periodScope`), every request kept for its "All time".
   */
  @Get("")
  async listLogs(
    @AuthUserWithPermission(LogsPage.requests) _user: User,
    @Context() context: RequestContext,
  ) {
    return listOf(context, sourceQuery(context), LOGS_TABLE);
  }

  /**
   * The same rows for the Overview: the recent requests table lives on a page
   * of its own permission, so it reads through a route of its own, over the
   * page's period.
   */
  @Get("recent")
  async listRecent(
    @AuthUserWithPermission(overviewTable) _user: User,
    @Context() context: RequestContext,
  ) {
    return listOf(context);
  }

  /**
   * The last requests of the route the Routes page selects, by the table's
   * permission, over the page's period. Without a route there is nothing to list, rather than every
   * request of the API.
   */
  @Get("routes")
  async listForRoutes(
    @AuthUserWithPermission(routesTable) _user: User,
    @Context() context: RequestContext,
  ) {
    return listOf(context, sourceQuery(context), ROUTE_TABLE);
  }

  /**
   * The Tester's reads: the call it sent, by its `x-request-id`
   * (`?requestId=`, the "Captured" tab), by the Tester's permission. Only
   * the Tester's own calls, to any route, and only by id.
   */
  @Get("tester")
  async listForTester(
    @AuthUserWithPermission(tester) _user: User,
    @Context() context: RequestContext,
  ) {
    const { requestId } = sourceQuery(context);
    ensure(requestId?.trim(), 400, REFUSALS.requestIdRequired);
    return listRequestLogs(requestLogs, { requestId }, null, {
      testerOnly: true,
    });
  }

  /**
   * The histogram above the logs, over the page's period as its selector
   * sends it (`preset`, or `from` / `to` for a custom range; `preset=all`
   * for every request kept), the last hour without one. `bucket` asks for a
   * bar length in ms, one the histogram offers and within its bar cap; the
   * period's own otherwise.
   */
  @Get("live")
  async getLive(
    @AuthUserWithPermission(LogsPage.live) _user: User,
    @Context() context: RequestContext,
  ) {
    const query = sourceQuery(context);
    return {
      ...(await getLiveTraffic(requestLogs, await scopeKeys(), {
        ...windowQueryFrom(query),
        bucket: query.bucket,
      })),
      retentionDays: getMaxLogDays(),
    };
  }

  /**
   * One request for the panel the Overview's recent requests open: the
   * permission of the table it is opened from, not the request logs page's.
   */
  @Get("recent/:id")
  async getRecentLog(
    @AuthUserWithPermission(overviewTable) _user: User,
    @Parameter("id", "param") id: string,
  ) {
    return logDetail(id, "overview");
  }

  /** One request for the Tester: the one it captured, or a replay. */
  @Get("tester/:id")
  async getTesterLog(
    @AuthUserWithPermission(tester) _user: User,
    @Parameter("id", "param") id: string,
  ) {
    return logDetail(id, "tester");
  }

  /** One request for the panel the Routes page's recent requests open. */
  @Get("routes/:id")
  async getRoutesLog(
    @AuthUserWithPermission(routesTable) _user: User,
    @Parameter("id", "param") id: string,
  ) {
    return logDetail(id, "routes");
  }

  @Get(":id")
  async getLog(
    @AuthUserWithPermission(LogsPage.requests) _user: User,
    @Parameter("id", "param") id: string,
  ) {
    return logDetail(id, "logs");
  }
}
