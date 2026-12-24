import { ApiSettingsModel, RouteModel } from "./db";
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
import {
  registerAutomationNodes,
  unregisterAutomationNodes,
} from "./automation";
import { setDashboardOrigin } from "./automation/console-link";
import { type DmsApiConfig, getBaseConfig, setConfig } from "./config";
import { registerLiveTopics } from "./realtime";
import { reportOutdatedApiProvider } from "./services/api-provider";
import {
  loadSettings,
  startStatisticsCopy,
  stopStatisticsCopy,
  syncRoutes,
} from "./services";
import {
  eraseMember,
  startErasures,
  stopErasures,
} from "./services/request-log/erasure";
import { isSensitiveHeader } from "./services/request-log/redaction";
import { automationConfigErrors } from "./services/route-call";
import { configErrors } from "./services/settings-form";
import { SCHEMA_NAME } from "./types/constants";
import { frontendModule } from "./frontend-module";

/** `deletedAt` is absent when the installed DMS is older than the field. */
type UserDeletion = UserDeletedHookPayload & { deletedAt?: Date };

/**
 * Pseudonymises the request logs of a deleted member, keeping the rows. The
 * DMS may run it several times for one member, long after the deletion.
 */
export async function onUserDeleted({
  userId,
  email,
  deletedAt = new Date(),
}: UserDeletion): Promise<void> {
  await eraseMember({ _id: userId, email, deletedAt });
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
 * Reports an API provider too old to name the matched route, binds the schema,
 * loads the settings, syncs the routes table, starts the copy
 * of the old statistics, takes up the erasures a stop cut, registers the
 * automation nodes, and has the live mode of the monitoring pages hear of new
 * requests. The event store applies the retentions.
 */
export async function start(): Promise<void> {
  await reportOutdatedApiProvider();
  await RegisterSchema(SCHEMA_NAME);
  await loadSettings(GetModel(ApiSettingsModel));
  const routesModel = GetModel(RouteModel);
  await syncRoutes(routesModel, getRegisteredRoutes());

  startStatisticsCopy(routesModel);
  startErasures();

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
  stopStatisticsCopy();
  await drainCaptures();
  stopErasures();
}
