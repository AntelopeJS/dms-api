import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { OldRouteStatisticsModel, routeStatistics } from "@/db";
import { MS_PER_HOUR } from "@/types";
import { clearAggregateCache } from "./aggregate-cache";
import { logBackgroundFailure } from "./background";
import { backdateRoutes, type RoutesStore } from "./routes-sync";

let secondCopy: NodeJS.Timeout | undefined;

/** Brings in the days the old table has, or counted more calls on, since the last copy. */
async function copyOldStatistics(): Promise<void> {
  try {
    const old = await GetModel(OldRouteStatisticsModel).getAll();
    const days = await routeStatistics.restore(old);
    clearAggregateCache();
    if (days > 0) {
      Logging.Info(
        `[dms-api] copied ${days} day(s) of route statistics to the event store`,
      );
    }
  } catch (err) {
    logBackgroundFailure("[dms-api] route statistics copy failed:", err);
  }
}

/**
 * Copies the statistics of the versions before the event store in the
 * background, then dates the routes from them. An instance that still runs such
 * a version during a deploy goes on counting in the old table, so the copy runs
 * again an hour later.
 */
export function startStatisticsCopy(routesModel: RoutesStore): void {
  void copyOldStatistics().then(() => backdateRoutes(routesModel));
  secondCopy = setTimeout(() => {
    void copyOldStatistics();
  }, MS_PER_HOUR).unref();
}

export function stopStatisticsCopy(): void {
  clearTimeout(secondCopy);
}
