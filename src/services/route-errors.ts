import type { BlockText } from "@antelopejs/interface-dms/base/types/composed-text";
import type { RequestLogModel } from "@/db";
import { aggregateMemo } from "./aggregate-cache";
import { shownComparison, versusText, withVersus } from "./comparison";
import { count, text } from "./composed-text";
import { logsLink } from "./links";
import type { RequestLogErrorGroup } from "@/db/models/request_log.model";
import { mergeErrorGroups } from "./route-health";
import type { RouteKey } from "./route-statistics";
import { scopeRouteKey } from "./scope";
import { rangeKey } from "./traffic-samples";
import {
  describeWindow,
  horizonOf,
  type TimeRange,
  type TimeWindow,
  type WindowInfo,
} from "./window";

/** One row of a DMS `TopListCard`. */
export interface RouteErrorItem {
  id: string;
  title: string;
  description: BlockText;
  value: number;
  icon: string;
  to: string;
  status: number;
  message: string | null;
  first: string;
  last: string;
  /** Its count over the period compared with; absent without one. */
  previous?: number;
}

const TOP_ERRORS_LIMIT = 5;
const CLIENT_ERROR = 400;
const SERVER_ERROR = 500;

/**
 * The route's errors over the period compared with, by group; null without
 * a comparison or when the logs of that period are already pruned (an error
 * count of a pruned period would read "none").
 */
async function previousErrorCounts(
  models: RouteErrorModels,
  route: RouteKey,
  window: TimeWindow,
): Promise<Map<string, number> | null> {
  if (!shownComparison(window) || !window.previous) return null;
  if (window.previous.from < horizonOf("minute", new Date())) return null;
  const groups = await routeErrorGroups(models, route, window.previous);
  return new Map(groups.map((group) => [errorId(group), group.count]));
}

function errorId(group: { status: number; message: string | null }): string {
  return `${group.status}:${group.message ?? ""}`;
}

/** The logs the errors of a route are read from. */
interface RouteErrorModels {
  logs: Pick<RequestLogModel, "errorGroups">;
}

const errorGroups = aggregateMemo<RequestLogErrorGroup[]>();

/**
 * A route's 4xx and 5xx over `range`, grouped by status and message, most
 * frequent first (then the latest first).
 */
export function routeErrorGroups(
  models: RouteErrorModels,
  route: RouteKey,
  range: TimeRange,
): Promise<RequestLogErrorGroup[]> {
  const key = scopeRouteKey(route.method, route.path);
  return errorGroups.cached(
    `route-errors:${key}:${rangeKey(range)}`,
    async () =>
      mergeErrorGroups(
        await models.logs.errorGroups({
          routeMethod: route.method,
          uri: route.path,
          since: range.from,
          until: range.to,
          statusMin: CLIENT_ERROR,
        }),
      ),
  );
}

/**
 * Why the route fails over the window: its errors grouped by status and
 * message, most frequent first, each linking to its requests in the logs
 * over the same window, and under a comparison its count then ("+200 % vs.
 * 4 previous period").
 */
export async function routeTopErrors(
  models: RouteErrorModels,
  route: RouteKey | undefined,
  window: TimeWindow,
  ref: string,
): Promise<{ items: RouteErrorItem[]; window: WindowInfo }> {
  const info = describeWindow(window);
  if (!route) return { items: [], window: info };
  const groups = await routeErrorGroups(models, route, window);
  const before = await previousErrorCounts(models, route, window);
  const comparison = shownComparison(window);
  return {
    items: groups.slice(0, TOP_ERRORS_LIMIT).map((group) => {
      const isServer = group.status >= SERVER_ERROR;
      const id = errorId(group);
      const previous = before ? (before.get(id) ?? 0) : undefined;
      return {
        id,
        title: group.message
          ? `${group.status} · ${group.message}`
          : String(group.status),
        description: withVersus(
          text(
            isServer
              ? "routes.statistics.server_error"
              : "routes.statistics.client_error",
            { at: { type: "relative", value: group.last.toISOString() } },
          ),
          comparison && previous !== undefined
            ? versusText(comparison, group.count, previous, count)
            : undefined,
        ),
        value: group.count,
        icon: isServer ? "i-ph-x-circle" : "i-ph-warning",
        to: logsLink({
          route: ref,
          error: group.message ?? undefined,
          tab: isServer ? "5xx" : "4xx",
          period: window,
          from: "routes",
        }),
        status: group.status,
        message: group.message,
        first: group.first.toISOString(),
        last: group.last.toISOString(),
        ...(previous !== undefined && { previous }),
      };
    }),
    window: info,
  };
}
