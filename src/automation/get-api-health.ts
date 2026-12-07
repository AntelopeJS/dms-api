import { GetModel } from "@antelopejs/interface-database-decorators";
import type { ActionType } from "@antelopejs/interface-dms-automation";
import { RequestLogModel, RouteStatisticsModel } from "@/db";
import { currentHealth } from "@/services/overview";
import { countRoutes } from "@/services/route-catalog";
import { getActiveScope } from "@/services/settings";
import {
  getStatusBreakdown,
  getSummaryKpis,
  type StatusBreakdown,
  type SummaryKpis,
} from "@/services/statistics-aggregate";
import {
  HEALTH_OUTPUT_PROPERTIES,
  type HealthOutput,
  healthOutput,
} from "./health-output";
import { fieldHint, fieldTitle, nodeText, titledProperties } from "./i18n";
import { objectSchema } from "./outputs";
import { activeScopeKeys } from "./scope";

interface GetApiHealthInput {
  days?: number;
}

type GetApiHealthOutput = SummaryKpis & {
  statusBreakdown: StatusBreakdown;
} & HealthOutput;

const MAX_BREAKDOWN_DAYS = 90;
const NODE = "getApiHealth";

export const getApiHealthAction: ActionType<
  GetApiHealthInput,
  GetApiHealthOutput
> = {
  id: "api.get-api-health",
  name: nodeText(NODE, "name"),
  description: nodeText(NODE, "description"),
  icon: "i-ph-heartbeat",
  sideEffects: false,
  inputSchema: {
    type: "object",
    properties: titledProperties({
      days: {
        type: "integer",
        title: fieldTitle(NODE, "days"),
        description: fieldHint(NODE, "days"),
        minimum: 1,
        maximum: MAX_BREAKDOWN_DAYS,
      },
    }),
    additionalProperties: false,
  },
  outputSchema: objectSchema({
    totalRoutes: {
      type: "number",
      description: fieldHint(NODE, "totalRoutes"),
    },
    failingRoutes: { type: "number" },
    slowRoutesCount: { type: "number" },
    averageLatencyMs: {
      type: "number",
      description: fieldHint(NODE, "averageLatencyMs"),
    },
    callsToday: {
      type: "number",
      description: fieldHint(NODE, "callsToday"),
    },
    errors24h: {
      type: "number",
      description: fieldHint(NODE, "errors24h"),
    },
    statusBreakdown: objectSchema({
      success: { type: "number" },
      clientErrors: { type: "number" },
      serverErrors: { type: "number" },
      total: { type: "number" },
    }),
    ...HEALTH_OUTPUT_PROPERTIES,
  }),
  async execute(input) {
    const keys = await activeScopeKeys();
    const statsModel = GetModel(RouteStatisticsModel);
    const [kpis, statusBreakdown, health] = await Promise.all([
      getSummaryKpis(
        { logs: GetModel(RequestLogModel), stats: statsModel },
        countRoutes(keys),
        keys,
      ),
      getStatusBreakdown(statsModel, input.days, keys),
      currentHealth(),
    ]);
    return {
      ...kpis,
      statusBreakdown,
      ...healthOutput(health, getActiveScope()),
    };
  },
};
