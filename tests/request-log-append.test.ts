import { setTimeout as pause } from "node:timers/promises";
import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type EventStoreProvider,
  internal,
  type StoredEvent,
} from "@antelopejs/interface-event-store";
import { expect, it } from "vitest";
import { drainCaptures } from "@/services/request-log/capture";
import { answered } from "./helpers/capture";

const APPEND_MS = 20;
/** What a PostgreSQL index entry leaves to a text, about. */
const INDEXED_TEXT_MAX = 2_600;

/** Provides a store that takes 20 ms per append, and returns the appends it took. */
function serveAppends(
  refuses: (event: StoredEvent) => boolean = () => false,
): StoredEvent[][] {
  const taken: StoredEvent[][] = [];
  const store: Pick<EventStoreProvider, "append"> = {
    append: async (_partition, events) => {
      await pause(APPEND_MS);
      if (events.some(refuses)) throw new Error("one event is refused");
      taken.push([...events]);
    },
  };
  ImplementInterface({ append: internal.append }, store);
  return taken;
}

function pathsOf(appends: StoredEvent[][]): unknown[] {
  return appends.flat().map(({ rawPath }) => rawPath);
}

it("sends the requests answered during an append together, each once", async () => {
  const appends = serveAppends();
  const paths = Array.from({ length: 1_000 }, (_, index) => `/burst/${index}`);
  for (const path of paths) answered(path, 200);
  await drainCaptures();

  expect(pathsOf(appends)).toEqual(paths);
  expect(appends.length).toBeLessThan(10);
});

it("stores a request to no route whose path is too long to index, path whole", async () => {
  const appends = serveAppends(
    ({ uri }) => JSON.stringify(uri).length > INDEXED_TEXT_MAX,
  );
  const path = `/nope/${"x".repeat(6_000)}`;
  answered(path, 404);
  await drainCaptures();

  expect(pathsOf(appends)).toEqual([path]);
});

it("loses only the request the store refuses, not those sent with it", async () => {
  const appends = serveAppends(({ rawPath }) => rawPath === "/refused");
  for (const path of ["/a", "/b", "/refused", "/c"]) answered(path, 200);
  await drainCaptures();
  answered("/later", 200);
  await drainCaptures();

  expect(new Set(pathsOf(appends))).toEqual(
    new Set(["/a", "/b", "/c", "/later"]),
  );
});
