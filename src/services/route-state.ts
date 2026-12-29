import { requestLogs, routeStatistics } from "@/db";
import { HEALTH_THRESHOLDS } from "./health-rules";
import { loadRouteHealth } from "./overview";
import { firstCallDays } from "./routes-sync";
import { scopeRouteKey } from "./scope";
import { loadRollups } from "./traffic";

/**
 * Every route's health by the rules the Overview applies, over the same last
 * 24 h, with the first day it was called: what the tree, the header and the
 * route automation nodes show next to a route.
 */
export async function routeStates() {
  const [{ lookback, routes }, first] = await Promise.all([
    loadRouteHealth({ logs: requestLogs }),
    loadRollups(routeStatistics).then(firstCallDays),
  ]);
  const healthWindow = {
    from: lookback.from.toISOString(),
    to: lookback.to.toISOString(),
    minutes: HEALTH_THRESHOLDS.lookbackMinutes,
  };
  const of = (method: string, path: string) => {
    const key = scopeRouteKey(method, path);
    const health = routes.get(key);
    const firstDay = first.get(key);
    return {
      requests: health?.traffic.requests ?? 0,
      state: health?.state ?? ("idle" as const),
      verdict: health?.verdict ?? ("idle" as const),
      incident: health?.incident
        ? {
            start: health.incident.start?.toISOString() ?? null,
            end: health.incident.end?.toISOString() ?? null,
          }
        : null,
      p95Ms: health?.p95Ms ?? null,
      firstCallAt:
        firstDay !== undefined ? new Date(firstDay).toISOString() : null,
      lastCallAt: health?.lastCall.toISOString() ?? null,
    };
  };
  return { healthWindow, of };
}
