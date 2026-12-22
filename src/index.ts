import { ApiSettingsModel, RouteModel, RouteStatisticsModel } from "./db";
import "./routes";
import { drainCaptures } from "./services/request-log/capture";
import "./pages";

import { getRegisteredRoutes } from "@antelopejs/interface-api";
import {
  GetModel,
  RegisterSchema,
} from "@antelopejs/interface-database-decorators";
import { GetClientBaseUrl } from "@antelopejs/interface-dms/client-base-url";
import {
  Hook,
  RegisterHook,
  UnregisterHook,
  type UserDeletedHookPayload,
} from "@antelopejs/interface-dms/hooks";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import cron, { type ScheduledTask } from "node-cron";
import {
  registerAutomationNodes,
  unregisterAutomationNodes,
} from "./automation";
import { setDashboardOrigin } from "./automation/console-link";
import { type DmsApiConfig, getBaseConfig, setConfig } from "./config";
import { registerLiveTopics } from "./realtime";
import { loadSettings, pruneAllStatistics, syncRoutes } from "./services";
import { eraseMember, finishErasures } from "./services/request-log/erasure";
import { isSensitiveHeader } from "./services/request-log/redaction";
import { automationConfigErrors } from "./services/route-call";
import { configErrors } from "./services/settings-form";
import { SCHEMA_NAME } from "./types/constants";
import { frontendModule } from "./frontend-module";

let pruneTask: ScheduledTask | null = null;

/** Pseudonymises the request logs of a deleted member, keeping the rows. */
export async function onUserDeleted(
  payload: UserDeletedHookPayload,
): Promise<void> {
  await eraseMember(payload.userId, payload.email);
}

/**
 * Applies the module configuration, and refuses at start a value the
 * Settings form could not save back.
 */
export async function construct(config?: Partial<DmsApiConfig>): Promise<void> {
  setConfig(config);
  const errors = [
    ...configErrors(getBaseConfig(), isSensitiveHeader),
    ...automationConfigErrors(getBaseConfig()),
  ];
  if (errors.length) {
    throw new Error(`[dms-api] invalid configuration: ${errors.join("; ")}`);
  }

  await AddFrontendModule(frontendModule());
}

/**
 * Binds the schema, loads the settings, syncs the routes table, schedules the
 * hourly retention pass of the statistics (the event store applies the one of
 * the request logs), registers the automation nodes, and has the live mode of
 * the monitoring pages hear of new requests.
 */
export async function start(): Promise<void> {
  await RegisterSchema(SCHEMA_NAME);
  await loadSettings(GetModel(ApiSettingsModel));
  const routesModel = GetModel(RouteModel);
  await syncRoutes(routesModel, getRegisteredRoutes());

  const statsModel = GetModel(RouteStatisticsModel);

  pruneTask = cron.schedule("0 * * * *", () => {
    void pruneAllStatistics(statsModel);
  });

  void GetClientBaseUrl()
    .then(setDashboardOrigin)
    .catch(() => setDashboardOrigin(null));
  await registerAutomationNodes();
  registerLiveTopics();
  RegisterHook(Hook.USER_DELETED, onUserDeleted);
}

export function destroy(): void {}

export async function stop(): Promise<void> {
  UnregisterHook(Hook.USER_DELETED, onUserDeleted);
  await unregisterAutomationNodes();
  if (pruneTask) {
    await pruneTask.stop();
    pruneTask = null;
  }
  await drainCaptures();
  await finishErasures();
}
