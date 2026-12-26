import { Logging } from "@antelopejs/interface-core/logging";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ApiSettings } from "@/db/tables/api_settings.table";
import { INSTANCE_SYNC_MS } from "@/types";

/** The settings table two servers share, holding what `save` last stored. */
function sharedTable() {
  let stored: ApiSettings | undefined;
  return {
    getSingleton: () => Promise.resolve(structuredClone(stored)),
    save(fields: Partial<ApiSettings>) {
      stored = {
        _id: "settings",
        scope: "all",
        statisticsLifetime: null,
        requestLogRetention: null,
        requestSlownessThreshold: null,
        requestLogMaxBodySize: null,
        requestLogCaptureHeaders: null,
        updatedAt: new Date(),
        ...fields,
      };
    },
  };
}

async function startServer(table: ReturnType<typeof sharedTable>) {
  vi.resetModules();
  const server = await import("@/services/settings");
  await server.loadSettings(table);
  server.startSettingsSync(table);
  stops.push(server.stopSettingsSync);
  return server;
}

const stops: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("applies on a server the settings saved on another, within 10 seconds", async () => {
  const table = sharedTable();
  table.save({ scope: "all" });
  const server = await startServer(table);

  table.save({ scope: "own", requestLogCaptureHeaders: ["accept"] });
  await vi.advanceTimersByTimeAsync(10_000);

  expect(server.getEffectiveSettings()).toMatchObject({
    scope: "own",
    requestLogCaptureHeaders: ["accept"],
  });
});

it("keeps the settings in force when the database does not answer, and reads them again after", async () => {
  const table = sharedTable();
  table.save({ scope: "all" });
  const server = await startServer(table);
  const { getSingleton } = table;
  table.getSingleton = () => Promise.reject(new Error("the database stopped"));
  await vi.advanceTimersByTimeAsync(INSTANCE_SYNC_MS);
  expect(server.getActiveScope()).toBe("all");

  table.save({ scope: "modules" });
  table.getSingleton = getSingleton;
  await vi.advanceTimersByTimeAsync(INSTANCE_SYNC_MS);
  expect(server.getActiveScope()).toBe("modules");
});

it("keeps a save over a read of the settings begun before it", async () => {
  const table = sharedTable();
  table.save({ scope: "all" });
  const server = await startServer(table);
  const before = await table.getSingleton();
  const slowRead = Promise.withResolvers<typeof before>();
  const { getSingleton } = table;
  table.getSingleton = () => slowRead.promise;
  await vi.advanceTimersByTimeAsync(INSTANCE_SYNC_MS);

  table.getSingleton = getSingleton;
  await server.updateSettings(
    {
      getSingleton,
      update: () => Promise.resolve(1),
      insert: () => Promise.reject(new Error("the settings are stored")),
    },
    { scope: "own" },
  );
  slowRead.resolve(before);
  await vi.advanceTimersByTimeAsync(0);

  expect(server.getActiveScope()).toBe("own");
});

it("logs a read that failed, but not one a stop cut", async () => {
  const logged = vi.spyOn(Logging, "Error").mockReturnValue();
  const table = sharedTable();
  await startServer(table);
  const { stopBackgroundWork } = await import("@/services/background");
  table.getSingleton = () => Promise.reject(new Error("the database stopped"));
  await vi.advanceTimersByTimeAsync(INSTANCE_SYNC_MS);
  expect(logged).toHaveBeenCalledOnce();

  const cut = Promise.withResolvers<undefined>();
  table.getSingleton = () => cut.promise;
  await vi.advanceTimersByTimeAsync(INSTANCE_SYNC_MS);
  stopBackgroundWork();
  cut.reject(new Error("the database is gone"));
  await vi.advanceTimersByTimeAsync(0);
  expect(logged).toHaveBeenCalledOnce();
});
