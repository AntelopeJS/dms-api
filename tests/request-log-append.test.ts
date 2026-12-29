import { setTimeout as pause } from "node:timers/promises";
import { ImplementInterface } from "@antelopejs/interface-core";
import { Logging } from "@antelopejs/interface-core/logging";
import {
  type EventStoreProvider,
  internal,
  type StoredEvent,
} from "@antelopejs/interface-event-store";
import { afterEach, expect, it, vi } from "vitest";
import { stop } from "@/index";
import { drainCaptures } from "@/services/request-log/capture";
import { issueTesterSourceToken } from "@/services/tester-source";
import { MS_PER_MINUTE } from "@/types";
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

const FAILED = "[dms-api] request log capture failed:";

const OUTAGE_START = new Date("2026-12-22T10:00:00.000Z");
const FIRST_LOGGED = "Error first logged at 2026-12-22T10:00:00.000Z";

/** Has every append fail with `refusal`, and returns the lines logged as errors. */
function refuseAppends(refusal: (event: StoredEvent) => Error) {
  vi.useFakeTimers({
    now: OUTAGE_START,
    toFake: ["Date", "setInterval", "clearInterval"],
  });
  const store: Pick<EventStoreProvider, "append"> = {
    append: (_partition, [event]) => Promise.reject(refusal(event)),
  };
  ImplementInterface({ append: internal.append }, store);
  return vi.spyOn(Logging, "Error").mockReturnValue().mock.calls;
}

async function answerBurst(count: number): Promise<void> {
  for (let index = 0; index < count; index++) answered(`/burst/${index}`, 200);
  await drainCaptures();
}

afterEach(async () => {
  await stop();
  vi.restoreAllMocks();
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

it("tells how many requests a stop left unstored", async () => {
  const hung = Promise.withResolvers<void>();
  ImplementInterface(
    { append: internal.append },
    { append: () => hung.promise },
  );
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(10));
  const lines = vi.spyOn(Logging, "Error").mockReturnValue().mock.calls;
  for (let index = 0; index < 250; index++) answered(`/burst/${index}`, 200);
  await stop();

  expect(lines).toEqual([
    [
      "[dms-api] request log capture: 250 requests still not stored when the stop gave up waiting",
    ],
  ]);
  hung.resolve();
  await drainCaptures();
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

it("logs an outage in full once, then one count a minute, until a minute without a repeat", async () => {
  const down = new Error("connect ECONNREFUSED");
  const lines = refuseAppends(() => down);
  await answerBurst(300);
  expect(lines.splice(0)).toEqual([[FAILED, down]]);

  vi.advanceTimersByTime(MS_PER_MINUTE);
  expect(lines.splice(0)).toEqual([[FAILED, `299 more ${FIRST_LOGGED}`]]);

  await answerBurst(40);
  vi.advanceTimersByTime(MS_PER_MINUTE);
  expect(lines.splice(0)).toEqual([[FAILED, `40 more ${FIRST_LOGGED}`]]);

  vi.advanceTimersByTime(10 * MS_PER_MINUTE);
  expect(lines).toEqual([]);
  await answerBurst(1);
  expect(lines).toEqual([[FAILED, down]]);
});

it("logs a second failure in full during an outage, and counts each apart", async () => {
  const timedOut = new RangeError("timed out");
  const diskFull = new Error("disk full");
  const lines = refuseAppends(({ rawPath }) =>
    rawPath === "/burst/7" || rawPath === "/burst/8" ? diskFull : timedOut,
  );
  await answerBurst(20);
  expect(lines.splice(0)).toEqual([
    [FAILED, timedOut],
    [FAILED, diskFull],
  ]);

  vi.advanceTimersByTime(MS_PER_MINUTE);
  expect(lines).toEqual([
    [FAILED, `17 more Range${FIRST_LOGGED}, 1 more ${FIRST_LOGGED}`],
  ]);
});

it("counts the failures together past ten messages, as some hold an id", async () => {
  const lines = refuseAppends(({ _id }) => new Error(`duplicate key ${_id}`));
  await answerBurst(300);
  expect(lines.splice(0)).toHaveLength(10);

  vi.advanceTimersByTime(MS_PER_MINUTE);
  expect(lines).toEqual([[FAILED, "290 more with other messages"]]);
});

it("tells at the exit of the process the failures that came after the stop", async () => {
  const closed = new Error("client was closed");
  const lines = refuseAppends(() => closed);
  const exitListeners = process.listeners("exit");
  await stop();
  await answerBurst(30);
  expect(lines.splice(0)).toEqual([[FAILED, closed]]);

  const [tell, ...rest] = process
    .listeners("exit")
    .filter((listener) => !exitListeners.includes(listener));
  expect(rest).toEqual([]);
  tell(0);
  expect(lines).toEqual([[FAILED, `29 more ${FIRST_LOGGED}`]]);
  expect(process.listeners("exit")).toEqual(exitListeners);
});
