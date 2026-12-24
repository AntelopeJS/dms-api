import { setTimeout as pause } from "node:timers/promises";
import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type EventStoreProvider,
  internal,
  type StoredEvent,
} from "@antelopejs/interface-event-store";
import { afterEach, expect, it, vi } from "vitest";
import { drainCaptures } from "@/services/request-log/capture";
import { issueTesterSourceToken } from "@/services/tester-source";
import { answered, handled } from "./helpers/capture";
import {
  registeredRoute,
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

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

afterEach(() => {
  vi.useRealTimers();
  unregisterRoutes();
});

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

it("counts a request that crosses midnight on the day of its stored date", async () => {
  vi.useFakeTimers({
    now: new Date(2026, 11, 22, 23, 59, 59),
    toFake: ["Date", "setTimeout"],
  });
  const [id] = registerRoutes(routeHandler("get", "/api/orders/:id"));
  const appends = serveAppends();
  handled("/api/orders/7", {
    matchedRoute: registeredRoute(id),
    body: new Promise((read) => setTimeout(read, 2_000, Buffer.from("{}"))),
  });
  await vi.advanceTimersByTimeAsync(2_000);
  await drainCaptures();

  expect(appends.flat()).toMatchObject([
    {
      timestamp: new Date(2026, 11, 23, 0, 0, 1),
      countedDay: new Date(2026, 11, 23),
      countedRoute: "GET:/api/orders/:id",
    },
  ]);
});

it("counts neither the Tester's requests nor those no route matched", async () => {
  const [id] = registerRoutes(routeHandler("get", "/api/orders/:id"));
  const matchedRoute = registeredRoute(id);
  const appends = serveAppends();
  const { header, value } = issueTesterSourceToken("user-1");
  handled("/api/orders/7", { matchedRoute, headers: { [header]: value } });
  handled("/api/typo");
  handled("/api/orders/7", { matchedRoute });
  await drainCaptures();

  expect(appends.flat().map(({ countedRoute }) => countedRoute)).toEqual([
    undefined,
    undefined,
    "GET:/api/orders/:id",
  ]);
});

it("stores the route the API selected, with that route's path params", async () => {
  const [, me, one] = registerRoutes(
    routeHandler("get", "/api/users/:id"),
    routeHandler("get", "/api/users/me"),
    routeHandler("get", "/api/teams/:team/users/:id"),
  );
  const appends = serveAppends();
  handled("/api/users/me", { matchedRoute: registeredRoute(me) });
  handled("/api/teams/a/users/7", { matchedRoute: registeredRoute(one) });
  await drainCaptures();

  expect(appends.flat()).toMatchObject([
    { routeId: me, uri: "/api/users/me", pathParams: {} },
    {
      routeId: one,
      uri: "/api/teams/:team/users/:id",
      pathParams: { team: "a", id: "7" },
    },
  ]);
});
