import { Logging } from "@antelopejs/interface-core/logging";
import { afterEach, expect, it, vi } from "vitest";
import { stop } from "@/index";
import { startBackgroundWork } from "@/services/background";
import { backdateRoutes, type RoutesStore } from "@/services/routes-sync";

const store: RoutesStore = {
  get: async () => undefined,
  getAll: async () => [],
  insert: async () => [],
  update: async () => 0,
  delete: async () => 0,
  setCreatedAt: async () => {},
};

async function dateRoutesWhile(event: () => Promise<void> | void) {
  const statistics = Promise.withResolvers<[]>();
  const dating = backdateRoutes(store, { getAll: () => statistics.promise });
  await event();
  statistics.reject(new Error("the database is gone"));
  await dating;
}

afterEach(() => {
  startBackgroundWork();
  vi.restoreAllMocks();
});

it("logs why background work failed, but not what a stop cut", async () => {
  const logged = vi.spyOn(Logging, "Error").mockImplementation(() => {});
  await dateRoutesWhile(stop);
  expect(logged).not.toHaveBeenCalled();

  startBackgroundWork();
  await dateRoutesWhile(() => {});
  expect(logged).toHaveBeenCalledOnce();
});
