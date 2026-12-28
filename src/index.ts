import { ApiSettingsModel, RouteModel } from "./db";
import "./routes";
import { captureFailures, drainCaptures } from "./services/request-log/capture";
import "./pages";

import { Logging } from "@antelopejs/interface-core/logging";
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
import { feedFailures } from "./services/live-feed";
import {
  loadSettings,
  startBackgroundWork,
  startSettingsSync,
  startStatisticsCopy,
  stopBackgroundWork,
  stopSettingsSync,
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
 * Writes the captured headers as the Settings form saves them, so that a save
 * of another setting leaves the list to the configuration. Those that carry a
 * credential are taken out and named in one warning.
 */
function normaliseCapturedHeaders(): void {
  const config = getBaseConfig();
  const names = [
    ...new Set(
      config.requestLogCaptureHeaders.map((name) => name.trim().toLowerCase()),
    ),
  ];
  const dropped = names.filter(isSensitiveHeader);
  setConfig({
    ...config,
    requestLogCaptureHeaders: names.filter((name) => !isSensitiveHeader(name)),
  });
  if (!dropped.length) return;
  Logging.Warn(
    `[dms-api] requestLogCaptureHeaders: not captured, as they carry a credential: ${dropped.join(", ")}`,
  );
}

/**
 * Applies the module configuration, and refuses at start a value the
 * Settings form could not save back, except a captured header that carries a
 * credential, which is left out of the capture.
 */
export async function construct(config?: Partial<DmsApiConfig>): Promise<void> {
  setConfig(config);
  const errors = [
    ...configErrors(getBaseConfig()),
    ...automationConfigErrors(getBaseConfig()),
  ];
  if (errors.length) {
    throw new Error(`[dms-api] invalid configuration: ${errors.join("; ")}`);
  }
  normaliseCapturedHeaders();

  await AddFrontendModule(frontendModule());
}

/**
 * Binds the schema first, since the start of another module may read a retention
 * from it. Then reports an API provider too old to name the matched route, loads
 * the settings and keeps them in step with the other instances, syncs the routes
 * table, starts the copy of the old statistics, takes up the erasures a stop cut,
 * registers the automation nodes, and has the live mode of the monitoring pages
 * hear of new requests. The event store applies the retentions.
 */
export async function start(): Promise<void> {
  await RegisterSchema(SCHEMA_NAME);
  await reportOutdatedApiProvider();
  const settingsModel = GetModel(ApiSettingsModel);
  await loadSettings(settingsModel);
  const routesModel = GetModel(RouteModel);
  await syncRoutes(routesModel);

  startBackgroundWork();
  startSettingsSync(settingsModel);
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
  stopBackgroundWork();
  UnregisterHook(Hook.USER_DELETED, onUserDeleted);
  await unregisterAutomationNodes();
  stopSettingsSync();
  stopStatisticsCopy();
  await drainCaptures();
  captureFailures.stop();
  feedFailures.stop();
  stopErasures();
}
