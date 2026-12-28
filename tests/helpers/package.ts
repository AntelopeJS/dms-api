import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";

const ROOT = join(__dirname, "..", "..");

const execFileAsync = promisify(execFile);

const dependencies = z.record(z.string(), z.string()).default({});

const manifestSchema = z.object({
  version: z.string(),
  main: z.string(),
  dmsFrontend: z.string(),
  antelopeJs: z.object({ skills: z.array(z.string()) }),
  dependencies,
  optionalDependencies: dependencies,
});

const packSchema = z.tuple([
  z.object({ files: z.array(z.object({ path: z.string() })) }),
]);

const versionSchema = z.object({ version: z.string() });

const frontendSchema = z.object({
  engines: z.object({ "@antelopejs/dms-frontend": z.string() }),
});

const casesSchema = z.object({
  version: z.number(),
  cases: z.array(
    z.object({
      id: z.string(),
      expect: z.object({ skills: z.array(z.string()) }),
    }),
  ),
});

/** A locale tree read as the dotted keys of its leaves, the empty key standing for a leaf itself. */
const localeKeysSchema: z.ZodType<string[], unknown> = z.lazy(() =>
  z.union([
    z.string().transform(() => [""]),
    z
      .record(z.string(), localeKeysSchema)
      .transform((entries) =>
        Object.entries(entries).flatMap(([key, inner]) =>
          inner.map((rest) => (rest ? `${key}.${rest}` : key)),
        ),
      ),
  ]),
);

/** A locale tree read as its leaves, each under its dotted key. */
const localeMessagesSchema: z.ZodType<[string, string][], unknown> = z.lazy(
  () =>
    z.union([
      z.string().transform((text): [string, string][] => [["", text]]),
      z
        .record(z.string(), localeMessagesSchema)
        .transform((entries) =>
          Object.entries(entries).flatMap(([key, inner]) =>
            inner.map(([rest, text]): [string, string] => [
              rest ? `${key}.${rest}` : key,
              text,
            ]),
          ),
        ),
    ]),
);

/** A file of the checkout as text, line endings normalised. */
export function readText(path: string): string {
  return readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
}

/** Whether a file of the checkout exists. */
export function exists(path: string): boolean {
  return existsSync(join(ROOT, path));
}

/**
 * Runs a command at the checkout's root and resolves to what it printed; rejects on a non-zero exit.
 *
 * Asynchronous on purpose: the build it runs takes the better part of a minute on a starved CPU,
 * and a synchronous child blocks the vitest worker's event loop for all of it. The worker's calls
 * to the main process time out after 60 s of their own timers, so a reply that arrived while the
 * loop was blocked is read only after that timer has fired, and the run fails with
 * `Timeout calling "onTaskUpdate"` although no test did.
 */
async function run(command: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  return stdout;
}

/** The root `package.json`. */
export function manifest() {
  return manifestSchema.parse(JSON.parse(readText("package.json")));
}

/** Builds the package without its type check, which `typecheck` runs, then lists the paths `npm pack` would put in the tarball. */
export async function packedFiles(): Promise<string[]> {
  await run("pnpm", ["run", "build", "--noCheck"]);
  const packed = packSchema.parse(
    JSON.parse(
      await run("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"]),
    ),
  );
  return packed[0].files.map((file) => file.path);
}

/** The `@antelopejs/dms-frontend` range the Vue layer declares in `engines`. */
export function rendererRange(): string {
  return frontendSchema.parse(JSON.parse(readText("frontend-vue/package.json")))
    .engines["@antelopejs/dms-frontend"];
}

/** The version of an installed package, resolved from the checkout's root. */
export function installedVersion(name: string): string {
  const require = createRequire(join(ROOT, "package.json"));
  return versionSchema.parse(require(`${name}/package.json`)).version;
}

/** The cases file of the published skill. */
export function skillCases() {
  return casesSchema.parse(JSON.parse(readText("skills/dms-api/cases.json")));
}

/** The dotted keys of every leaf of a locale file of the Vue layer. */
export function localeKeys(file: string): string[] {
  return localeKeysSchema.parse(
    JSON.parse(readText(`frontend-vue/i18n/locales/${file}`)),
  );
}

/** Every message of a locale file of the Vue layer, by its dotted key. */
export function localeMessages(file: string): Map<string, string> {
  return new Map(
    localeMessagesSchema.parse(
      JSON.parse(readText(`frontend-vue/i18n/locales/${file}`)),
    ),
  );
}

const journeysModuleSchema = z.object({
  journeys: z.array(z.object({ id: z.string() })),
});

/** Each feature of `e2e/journeys/`, named after its file, mapped to the ids of the journeys it exports. */
export async function journeyFeatures(): Promise<Map<string, string[]>> {
  const folder = join(ROOT, "e2e", "journeys");
  const files = readdirSync(folder).filter((file) => file.endsWith(".mjs"));
  const features = await Promise.all(
    files.map(async (file) => {
      const module: unknown = await import(
        pathToFileURL(join(folder, file)).href
      );
      const { journeys } = journeysModuleSchema.parse(module);
      return [basename(file, ".mjs"), journeys.map(({ id }) => id)] as const;
    }),
  );
  return new Map(features);
}
