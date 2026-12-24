import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ImplementInterface } from "@antelopejs/interface-core";
import { Logging } from "@antelopejs/interface-core/logging";
import {
  GetModuleInfo,
  ListModules,
  type ModuleInfo,
} from "@antelopejs/interface-core/modules";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { reportOutdatedApiProvider } from "@/services/api-provider";

let folder: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "dms-api-provider-"));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

/** A project of one module, the package `name` at `version`; returns the errors its start logs. */
async function errorsWith(name: string, version: string): Promise<string[]> {
  await writeFile(
    join(folder, "package.json"),
    JSON.stringify({ name, version }),
  );
  const info: ModuleInfo = {
    source: { type: "package" },
    config: {},
    importOverrides: {},
    disabledExports: [],
    status: "active",
    localPath: folder,
  };
  ImplementInterface(
    { ListModules, GetModuleInfo },
    {
      ListModules: () => Promise.resolve(["server"]),
      GetModuleInfo: () => Promise.resolve(info),
    },
  );
  const error = vi.spyOn(Logging, "Error").mockImplementation(() => {});
  await reportOutdatedApiProvider();
  const messages = error.mock.calls.map(([message]) => String(message));
  error.mockRestore();
  return messages;
}

it("names the release needed on an @antelopejs/api that sets no matched route", async () => {
  for (const version of ["1.9.0", "1.7.14-next.210.g2631300"]) {
    expect(await errorsWith("@antelopejs/api", version)).toEqual([
      expect.stringContaining(
        `@antelopejs/api ${version} is too old: install a release later than 1.9.0`,
      ),
    ]);
  }
});

it("says nothing about a later release, its previews, or another provider", async () => {
  for (const version of ["1.9.1-next.1.gabcdef0", "1.10.0"]) {
    expect(await errorsWith("@antelopejs/api", version)).toEqual([]);
  }
  expect(await errorsWith("@acme/http", "1.0.0")).toEqual([]);
});
