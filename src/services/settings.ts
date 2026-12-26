import {
  applyConfigOverrides,
  type DmsApiConfig,
  getBaseConfig,
  getConfig,
} from "@/config";
import type { ApiSettingsModel } from "@/db";
import type { ApiSettings } from "@/db/tables/api_settings.table";
import { INSTANCE_SYNC_MS } from "@/types";
import { logBackgroundFailure } from "./background";
import { isRouteScope, type RouteScope } from "./scope";

/**
 * Runtime settings service.
 *
 * The `api_settings` singleton document stores the Settings-page values:
 * the route scope plus numeric overrides of the code-level config. On load
 * (module start, then every {@link INSTANCE_SYNC_MS} for what another instance
 * saved) and on every save, the numeric overrides are pushed into the config
 * layer (`applyConfigOverrides`) so every existing `getConfig()`
 * call site — capture middleware, aggregations — picks them up
 * without knowing about the DB. The scope is cached here for synchronous
 * access from the read endpoints.
 *
 * The body capture limit set in `antelope.config.ts` is a ceiling: a stored
 * setting above it is capped to it.
 */
export interface ApiSettingsPayload {
  scope: RouteScope;
  statisticsLifetime: number;
  requestLogRetention: number;
  requestSlownessThreshold: number;
  requestLogMaxBodySize: number;
  requestLogCaptureHeaders: string[];
}

export interface ApiSettingsUpdate {
  scope?: RouteScope;
  statisticsLifetime?: number | null;
  requestLogRetention?: number | null;
  requestSlownessThreshold?: number | null;
  requestLogMaxBodySize?: number | null;
  requestLogCaptureHeaders?: string[] | null;
}

const DEFAULT_SCOPE: RouteScope = "own";

let activeScope: RouteScope = DEFAULT_SCOPE;
/** Counts the saves of this instance, to tell a read one of them outdated. */
let saves = 0;
let sync: NodeJS.Timeout | undefined;

/** Scope currently applied to the monitoring pages (cached in memory). */
export function getActiveScope(): RouteScope {
  return activeScope;
}

function overridesFrom(doc: SettingsDocument): Partial<DmsApiConfig> {
  const overrides: Partial<DmsApiConfig> = {};
  if (doc.statisticsLifetime != null) {
    overrides.statisticsLifetime = doc.statisticsLifetime;
  }
  if (doc.requestLogRetention != null) {
    overrides.requestLogRetention = doc.requestLogRetention;
  }
  if (doc.requestSlownessThreshold != null) {
    overrides.requestSlownessThreshold = doc.requestSlownessThreshold;
  }
  if (doc.requestLogMaxBodySize != null) {
    overrides.requestLogMaxBodySize = Math.min(
      doc.requestLogMaxBodySize,
      getBaseConfig().requestLogMaxBodySize,
    );
  }
  if (doc.requestLogCaptureHeaders != null) {
    overrides.requestLogCaptureHeaders = doc.requestLogCaptureHeaders;
  }
  return overrides;
}

type SettingsDocument = Pick<
  ApiSettings,
  | "scope"
  | "statisticsLifetime"
  | "requestLogRetention"
  | "requestSlownessThreshold"
  | "requestLogMaxBodySize"
  | "requestLogCaptureHeaders"
>;

function applyDocument(doc: SettingsDocument | undefined): void {
  activeScope = doc && isRouteScope(doc.scope) ? doc.scope : DEFAULT_SCOPE;
  applyConfigOverrides(doc ? overridesFrom(doc) : {});
}

type SettingsReader = Pick<ApiSettingsModel, "getSingleton">;
type SettingsStore = Pick<
  ApiSettingsModel,
  "getSingleton" | "insert" | "update"
>;

/**
 * Loads the persisted settings and applies them, unless this instance saved
 * others while they were read.
 */
export async function loadSettings(model: SettingsReader): Promise<void> {
  const savesBefore = saves;
  const doc = await model.getSingleton();
  if (saves === savesBefore) applyDocument(doc);
}

/**
 * Loads the settings again every {@link INSTANCE_SYNC_MS}, so those saved on
 * another instance apply on this one. A read that fails is logged and leaves
 * the values in force.
 */
export function startSettingsSync(model: SettingsReader): void {
  stopSettingsSync();
  sync = setInterval(() => {
    void loadSettings(model).catch((err: unknown) => {
      logBackgroundFailure("[dms-api] reading the saved settings failed:", err);
    });
  }, INSTANCE_SYNC_MS).unref();
}

export function stopSettingsSync(): void {
  clearInterval(sync);
}

/** Effective values currently in force (config defaults + DB overrides). */
export function getEffectiveSettings(): ApiSettingsPayload {
  const config = getConfig();
  return {
    scope: activeScope,
    statisticsLifetime: config.statisticsLifetime,
    requestLogRetention: config.requestLogRetention,
    requestSlownessThreshold: config.requestSlownessThreshold,
    requestLogMaxBodySize: config.requestLogMaxBodySize,
    requestLogCaptureHeaders: config.requestLogCaptureHeaders,
  };
}

/**
 * Persist a settings update (partial; `null` clears a numeric override back
 * to the config default) and re-apply the merged result immediately.
 */
type SettingsDoc = Awaited<ReturnType<ApiSettingsModel["getSingleton"]>>;

export async function updateSettings(
  model: SettingsStore,
  update: ApiSettingsUpdate,
): Promise<ApiSettingsPayload> {
  const existing = await model.getSingleton();
  const next = buildNextSettings(update, existing);
  await persistSettings(model, next, existing);
  saves += 1;
  applyDocument(next);
  return getEffectiveSettings();
}

function buildNextSettings(
  update: ApiSettingsUpdate,
  existing: SettingsDoc,
): SettingsDocument {
  return {
    scope:
      update.scope ??
      (existing && isRouteScope(existing.scope)
        ? existing.scope
        : DEFAULT_SCOPE),
    statisticsLifetime: resolveOverride(
      update.statisticsLifetime,
      existing?.statisticsLifetime,
    ),
    requestLogRetention: resolveOverride(
      update.requestLogRetention,
      existing?.requestLogRetention,
    ),
    requestSlownessThreshold: resolveOverride(
      update.requestSlownessThreshold,
      existing?.requestSlownessThreshold,
    ),
    requestLogMaxBodySize: resolveOverride(
      update.requestLogMaxBodySize,
      existing?.requestLogMaxBodySize,
    ),
    requestLogCaptureHeaders: resolveOverride(
      update.requestLogCaptureHeaders,
      existing?.requestLogCaptureHeaders,
    ),
  };
}

/**
 * Writes `next` over the settings row. Without a row it reads the singleton
 * again before inserting, to guard against a concurrent first save that would
 * create a duplicate singleton row.
 */
async function persistSettings(
  model: SettingsStore,
  next: SettingsDocument,
  existing: SettingsDoc,
): Promise<void> {
  if (existing) {
    Object.assign(existing, next);
    await model.update(existing);
    return;
  }
  const raceCheck = await model.getSingleton();
  if (raceCheck) {
    Object.assign(raceCheck, next);
    await model.update(raceCheck);
  } else {
    await model.insert({ ...next, updatedAt: new Date() });
  }
}

/** `undefined` keeps the stored value, `null` clears it, a value sets it. */
function resolveOverride<T>(
  incoming: T | null | undefined,
  stored: T | null | undefined,
): T | null {
  if (incoming === undefined) return stored ?? null;
  return incoming;
}
