import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GetModuleInfo, ListModules } from "@antelopejs/interface-core/modules";
import { Logging } from "@antelopejs/interface-core/logging";
import { lte, valid } from "semver";
import { z } from "zod";

const API_PACKAGE = "@antelopejs/api";
/** The last release of it that leaves `RequestContext.matchedRoute` unset. */
const LAST_WITHOUT_MATCHED_ROUTE = "1.9.0";

const manifestSchema = z.object({ name: z.string(), version: z.string() });

/** A module's package name and version; undefined when it has no readable manifest. */
async function manifestOf(id: string) {
  try {
    const { localPath } = await GetModuleInfo(id);
    const text = await readFile(join(localPath, "package.json"), "utf8");
    return manifestSchema.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/**
 * Logs an error when the project's `@antelopejs/api` predates
 * `RequestContext.matchedRoute`: the request logs then name no route, and
 * nothing else says so. Neither another provider nor a version that is not
 * semver is judged.
 */
export async function reportOutdatedApiProvider(): Promise<void> {
  const ids = await ListModules();
  const manifests = await Promise.all(ids.map(manifestOf));
  const api = manifests.find((manifest) => manifest?.name === API_PACKAGE);
  if (!api || !valid(api.version)) return;
  if (!lte(api.version, LAST_WITHOUT_MATCHED_ROUTE)) return;
  Logging.Error(
    `[dms-api] ${API_PACKAGE} ${api.version} is too old: install a release later than ${LAST_WITHOUT_MATCHED_ROUTE}. Until then every request is logged as matching no route, route statistics, health and incidents stop counting, and the DMS console's own calls enter the logs.`,
  );
}
