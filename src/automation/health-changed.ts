import type { TriggerType } from "@antelopejs/interface-dms-automation";
import { currentHealth, type HealthVerdict } from "@/services/overview";
import { getActiveScope } from "@/services/settings";
import { fieldTitle, nodeText, titledProperties } from "./i18n";
import {
  HEALTH_OUTPUT_PROPERTIES,
  type HealthOutput,
  healthOutput,
} from "./health-output";
import { INTERVAL_CONFIG, objectSchema, pollMinute, VERDICTS } from "./outputs";
import { type PollHandle, startPolling, stopPolling } from "./poll";
import { refreshSettings } from "./scope";

const NODE = "healthChanged";

interface HealthChangedConfig {
  intervalSeconds?: number;
  verdicts?: HealthVerdict[];
}

type HealthChangedOutput = HealthOutput & {
  deliveryId: string;
  previousVerdict: HealthVerdict;
};

const DEFAULT_VERDICTS: HealthVerdict[] = ["degraded", "down", "recovered"];

/** Same for one entry into a verdict, whichever instance saw it. */
function healthDeliveryId(output: HealthOutput): string {
  const since =
    output.verdictSince ??
    output.incidentStart ??
    pollMinute(new Date(output.checkedAt));
  return `api.health-changed:${output.verdict}:${since}`;
}

/** Reads the API verdict a poll compares with the previous one. */
export type HealthReader = () => Promise<HealthOutput>;

/** The verdict of the routes under the saved scope, the settings read again first. */
async function readHealth(): Promise<HealthOutput> {
  await refreshSettings();
  return healthOutput(await currentHealth(), getActiveScope());
}

/** The trigger, polling the verdict `read` answers. */
export function healthChangedTriggerOf(
  read: HealthReader = readHealth,
): TriggerType<HealthChangedConfig, HealthChangedOutput, PollHandle> {
  return {
    id: "api.health-changed",
    name: nodeText(NODE, "name"),
    description: nodeText(NODE, "description"),
    icon: "i-ph-pulse",
    cluster: "singleton",
    configSchema: {
      type: "object",
      properties: titledProperties({
        intervalSeconds: INTERVAL_CONFIG,
        verdicts: {
          type: "array",
          title: fieldTitle(NODE, "verdicts"),
          items: { type: "string", enum: [...VERDICTS] },
          default: DEFAULT_VERDICTS,
          minItems: 1,
          uniqueItems: true,
        },
      }),
      additionalProperties: false,
    },
    outputSchema: objectSchema({
      deliveryId: { type: "string" },
      previousVerdict: { type: "string", enum: [...VERDICTS] },
      ...HEALTH_OUTPUT_PROPERTIES,
    }),
    /**
     * Polls the verdict and emits when it differs from the previous poll's and
     * the new one is watched. The first poll seeds the baseline silently; a
     * verdict not watched still moves it. A failing poll keeps the timer.
     */
    async activate(config, emit) {
      const watched = new Set<HealthVerdict>(
        config.verdicts?.length ? config.verdicts : DEFAULT_VERDICTS,
      );
      let previous: HealthVerdict | undefined;

      return startPolling(
        "health-changed",
        config.intervalSeconds,
        async (handle) => {
          const output = await read();
          const before = previous;
          previous = output.verdict;
          if (
            before !== undefined &&
            before !== output.verdict &&
            watched.has(output.verdict) &&
            !handle.stopped
          ) {
            emit({
              ...output,
              deliveryId: healthDeliveryId(output),
              previousVerdict: before,
            });
          }
        },
      );
    },
    deactivate: stopPolling,
  };
}

export const healthChangedTrigger = healthChangedTriggerOf();
