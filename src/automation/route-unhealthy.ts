import type { TriggerType } from "@antelopejs/interface-dms-automation";
import { requestLogs } from "@/db";
import {
  getWatchList,
  type WatchListItem,
} from "@/services/statistics-aggregate";
import { fieldHint, fieldTitle, nodeText, titledProperties } from "./i18n";
import { INTERVAL_CONFIG, pollMinute } from "./outputs";
import { type PollHandle, startPolling, stopPolling } from "./poll";
import { activeScopeKeys } from "./scope";

type Flag = WatchListItem["flag"];

type RouteUnhealthyOutput = WatchListItem & { deliveryId: string };

interface RouteUnhealthyConfig {
  intervalSeconds?: number;
  flags?: Flag[];
}

const NODE = "routeUnhealthy";
const DEFAULT_FLAGS: Flag[] = ["broken", "slow"];

export const routeUnhealthyTrigger: TriggerType<
  RouteUnhealthyConfig,
  RouteUnhealthyOutput,
  PollHandle
> = {
  id: "api.route-unhealthy",
  name: nodeText(NODE, "name"),
  description: nodeText(NODE, "description"),
  icon: "i-ph-warning",
  cluster: "singleton",
  configSchema: {
    type: "object",
    properties: titledProperties({
      intervalSeconds: INTERVAL_CONFIG,
      flags: {
        type: "array",
        title: fieldTitle(NODE, "flags"),
        items: { type: "string", enum: ["broken", "slow", "warn"] },
        default: DEFAULT_FLAGS,
      },
    }),
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: titledProperties({
      deliveryId: {
        type: "string",
        description: fieldHint(NODE, "deliveryId"),
      },
      routeKey: { type: "string" },
      method: { type: "string" },
      uri: { type: "string" },
      flag: { type: "string", enum: ["broken", "slow", "warn"] },
      errorRate: { type: "number" },
      averageLatencyMs: { type: "number" },
      requestsLast24h: { type: "number" },
    }),
  },
  /**
   * Polls the watch list every interval and emits a route whose flag changed
   * to a monitored one. The first poll seeds the baseline without emitting,
   * so (re)activation does not re-alert for routes that were already
   * unhealthy. The whole list is read (Infinity): transitions are tracked
   * here, never a truncated top-N. A route gone from the list recovered: it is
   * forgotten, so a relapse fires. A failing poll never kills the interval.
   */
  async activate(config, emit) {
    const monitored = new Set<Flag>(
      config.flags?.length ? config.flags : DEFAULT_FLAGS,
    );
    const previousFlags = new Map<string, Flag>();
    let seeded = false;

    return startPolling(
      "route-unhealthy",
      config.intervalSeconds,
      async (handle) => {
        const keys = await activeScopeKeys();
        const minute = pollMinute(new Date());
        const items = await getWatchList(requestLogs, keys);
        const seen = new Set<string>();
        for (const item of items) {
          seen.add(item.routeKey);
          const previous = previousFlags.get(item.routeKey);
          previousFlags.set(item.routeKey, item.flag);
          if (
            seeded &&
            !handle.stopped &&
            previous !== item.flag &&
            monitored.has(item.flag)
          ) {
            emit({
              ...item,
              deliveryId: `api.route-unhealthy:${item.routeKey}:${item.flag}:${minute}`,
            });
          }
        }
        for (const key of previousFlags.keys()) {
          if (!seen.has(key)) previousFlags.delete(key);
        }
        seeded = true;
      },
    );
  },
  deactivate: stopPolling,
};
