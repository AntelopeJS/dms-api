import { HTTPResult } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import { RunQuery } from "@antelopejs/interface-database/query";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import {
  internal as realtime,
  PublishMessage,
  type PublishMessageOptions,
  type RealtimeMessage,
  type RealtimeMessageHandler,
} from "@antelopejs/interface-dms/realtime";
import { internal } from "@antelopejs/interface-event-store";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestLogs, RouteModel, routeStatistics, sourceUserOf } from "@/db";
import { PSEUDONYMISED } from "@/db/models/request_log.erasure";
import type { RequestLog } from "@/db/tables/request_log.table";
import { onUserDeleted } from "@/index";
import { getActivity } from "@/services/activity";
import { clearAggregateCache } from "@/services/aggregate-cache";
import {
  drainCaptures,
  resolveRequestRoute,
} from "@/services/request-log/capture";
import { startErasures, stopErasures } from "@/services/request-log/erasure";
import { getRouteDetail } from "@/services/route-catalog";
import { forgetRecentScan, type SampleSource } from "@/services/traffic";
import { INSTANCE_SYNC_MS, MS_PER_HOUR, MS_PER_MINUTE } from "@/types";
import { received } from "./helpers/capture";
import { serveTable } from "./helpers/database";
import { serveEvents } from "./helpers/events";
import {
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

const MEMBER: UserDeletedHookPayload = {
  userId: "user-42",
  email: "jane.doe+api@example.com",
  tenantIds: [],
  reason: "self",
};

function logged(_id: string, fields: Partial<RequestLog>): RequestLog {
  return {
    _id,
    timestamp: new Date(),
    method: "POST",
    uri: "/api/members/:id",
    rawPath: "/api/members/7",
    pathParams: { id: "7" },
    query: {},
    requestHeaders: {},
    requestBodyTruncated: false,
    statusCode: 200,
    responseHeaders: {},
    responseBodyTruncated: false,
    redactions: { query: 0, requestBody: 0, responseBody: 0, headers: [] },
    ...fields,
  };
}

const LONG_PATH = `/nope/${"x".repeat(2_034)}jane.doe%2Bapi%40example.com`;

const LOGS = {
  url: {
    rawPath: `/api/members/${MEMBER.userId}`,
    pathParams: { id: MEMBER.userId },
  },
  "encoded-url": {
    uri: "/nope/jane.doe%2Bapi%40example.com",
    rawPath: "/nope/jane.doe%2Bapi%40example.com",
  },
  "long-url-cut-inside-the-email": {
    uri: resolveRequestRoute("GET", LONG_PATH, undefined).uri,
    rawPath: LONG_PATH,
  },
  "request-header": {
    requestHeaders: { referer: `https://shop.example/${MEMBER.userId}` },
  },
  "response-header": {
    responseHeaders: { location: `/members?mail=${MEMBER.email}` },
  },
  "request-body": {
    requestBody: JSON.stringify({ note: `"${MEMBER.email.toUpperCase()}"` }),
  },
  "tester-call": {
    source: "tester",
    sourceUser: sourceUserOf(MEMBER.userId),
  },
  "response-body": { responseBody: JSON.stringify({ id: MEMBER.userId }) },
  "someone-else": {
    requestBody: '{"id":"user-7"}',
    ip: "10.0.0.7",
    userAgent: "curl/8",
  },
} satisfies Record<string, Partial<RequestLog>>;

const DELETED_AT = new Date("2026-12-22T10:00:00.000Z");
const FIVE_MINUTES = 300_000;

/** Makes every read of the event store fail, until the next `serveEvents`. */
function cutEvents(): void {
  ImplementInterface(
    { read: internal.read },
    { read: () => Promise.reject(new Error("the store stopped")) },
  );
}

let recorded: ReadonlyMap<string, object>;

beforeEach(async () => {
  vi.useFakeTimers({ now: DELETED_AT });
  clearAggregateCache();
  forgetRecentScan();
  recorded = await serveTable("member_erasures");
});

afterEach(() => {
  stopErasures();
  vi.useRealTimers();
});

it("leaves no trace of a deleted member in the stored logs, those readable 5 seconds late included", async () => {
  const stored = serveEvents([], [0, 5_000]);
  for (const [id, fields] of Object.entries(LOGS)) {
    await requestLogs.append(logged(id, fields));
  }
  const untouched = structuredClone(
    stored.find(({ _id }) => _id === "someone-else"),
  );

  await onUserDeleted(MEMBER);
  await vi.advanceTimersByTimeAsync(60_000);

  const text = decodeURIComponent(JSON.stringify(stored)).toLowerCase();
  expect(text).not.toContain(MEMBER.userId);
  expect(text).not.toContain("jane.doe");
  expect(text).not.toContain(sourceUserOf(MEMBER.userId).toLowerCase());
  expect(stored.map(({ _id }) => _id)).toEqual(Object.keys(LOGS));
  expect(stored.at(-1)).toEqual(untouched);
  expect(recorded.size).toBe(0);
});

it("stores no trace of a deleted member in the requests answered long after the erasure, and keeps those of a new account with their email", async () => {
  const stored = serveEvents([]);
  const naming = () =>
    new HTTPResult(200, JSON.stringify(MEMBER), "application/json");
  const byEmail = () =>
    new HTTPResult(200, { closed: MEMBER.email }, "application/json");
  const answerEarlier = received("/api/account/export");
  await vi.advanceTimersByTimeAsync(1_000);
  const answerDeletion = received("/api/account/close");
  await onUserDeleted({ ...MEMBER, userId: "user-7", email: "x@example.com" });
  await onUserDeleted(MEMBER);
  await vi.advanceTimersByTimeAsync(1_000);
  const answerSignup = received("/api/signup");
  await vi.advanceTimersByTimeAsync(FIVE_MINUTES);

  answerEarlier(naming());
  answerDeletion(byEmail());
  answerSignup(byEmail());
  await drainCaptures();

  expect(recorded.size).toBe(0);
  expect(stored).toMatchObject([
    { rawPath: "/api/account/export", ...PSEUDONYMISED },
    { rawPath: "/api/account/close", ...PSEUDONYMISED },
    {
      rawPath: "/api/signup",
      responseBody: JSON.stringify({ closed: MEMBER.email }),
    },
  ]);
});

it("searches again, after a restart, the logs of a member deleted seconds before a stop", async () => {
  const stored = serveEvents([], [5_000]);
  await requestLogs.append(logged("url", LOGS.url));
  await onUserDeleted(MEMBER);

  stopErasures();
  await vi.advanceTimersByTimeAsync(60_000);
  startErasures();
  await vi.advanceTimersByTimeAsync(60_000);

  expect(JSON.stringify(stored)).not.toContain(MEMBER.userId);
  expect(recorded.size).toBe(0);
});

it("tries again within the hour, without a restart, an erasure the event store cut", async () => {
  startErasures();
  cutEvents();
  await onUserDeleted(MEMBER);

  const stored = serveEvents([]);
  await requestLogs.append(logged("url", LOGS.url));
  await vi.advanceTimersByTimeAsync(MS_PER_HOUR + 60_000);

  expect(JSON.stringify(stored)).not.toContain(MEMBER.userId);
  expect(recorded.size).toBe(0);
});

it("erases a member when the hook runs again after a run that recorded them, then failed, as of the first run", async () => {
  cutEvents();
  await Promise.allSettled([onUserDeleted(MEMBER)]);

  await vi.advanceTimersByTimeAsync(FIVE_MINUTES);
  const stored = serveEvents([]);
  await requestLogs.append(logged("url", LOGS.url));
  await requestLogs.append(logged("new-account", LOGS["encoded-url"]));
  const newAccount = structuredClone(stored.at(-1));
  await onUserDeleted(MEMBER);

  expect(JSON.stringify(stored)).not.toContain(MEMBER.userId);
  expect(stored.at(-1)).toEqual(newAccount);
});

it("fails when the database does not record the member, so that the DMS runs it again", async () => {
  serveEvents([]);
  ImplementInterface(
    { RunQuery },
    {
      RunQuery: (stages: Parameters<typeof RunQuery>[0]) =>
        stages.some(({ stage }) => stage === "insert")
          ? Promise.reject(new Error("the database stopped"))
          : Promise.resolve(undefined),
    },
  );

  await expect(onUserDeleted(MEMBER)).rejects.toThrow("the database stopped");
});

it.each([
  {
    limit: "the deletion date the DMS gives",
    payload: { ...MEMBER, deletedAt: DELETED_AT },
    ranAt: DELETED_AT.getTime() + FIVE_MINUTES,
  },
  {
    limit: "the first run, when an older DMS gives no date",
    payload: MEMBER,
    ranAt: DELETED_AT.getTime(),
  },
])(
  "erases by email, in a late try, only the requests that started before $limit",
  async ({ payload, ranAt }) => {
    startErasures();
    vi.setSystemTime(ranAt);
    cutEvents();
    await Promise.allSettled([onUserDeleted(payload)]);

    const stored = serveEvents([]);
    const naming = { requestBody: JSON.stringify({ email: MEMBER.email }) };
    const answered = new Date(DELETED_AT.getTime() + 80_000);
    const theirs = {
      "before-the-deletion": {
        ...naming,
        timestamp: new Date(ranAt - MS_PER_HOUR),
      },
      "the-deletion-itself": {
        ...naming,
        timestamp: answered,
        responseTimeMs: 80_020.5,
      },
      "their-id-later": { ...LOGS.url, timestamp: answered },
    };
    const newAccounts = {
      signup: { ...naming, timestamp: answered, responseTimeMs: 79_990 },
      "no-route": {
        uri: LOGS["encoded-url"].uri,
        rawPath: LOGS["encoded-url"].rawPath,
        timestamp: answered,
        responseTimeMs: null,
      },
    };
    for (const [id, fields] of Object.entries({ ...theirs, ...newAccounts })) {
      await requestLogs.append(logged(id, fields));
    }
    const before = structuredClone(stored);
    await vi.advanceTimersByTimeAsync(MS_PER_HOUR + 60_000);

    const changed = stored.filter(
      (log, index) => JSON.stringify(log) !== JSON.stringify(before[index]),
    );
    expect(changed.map(({ _id }) => _id)).toEqual(Object.keys(theirs));
    const text = JSON.stringify(changed).toLowerCase();
    expect(text).not.toContain(MEMBER.email);
    expect(text).not.toContain(MEMBER.userId);
    expect(recorded.size).toBe(0);
  },
);

/** The incident journal of the Overview, as text. */
async function journal(logs: SampleSource = requestLogs): Promise<string> {
  const routes = { getAll: () => Promise.resolve([]) };
  return JSON.stringify(await getActivity({ logs, routes }, null));
}

function failed(minutesAgo: number): RequestLog {
  return logged(`failed-${minutesAgo}`, {
    timestamp: new Date(Date.now() - minutesAgo * MS_PER_MINUTE),
    statusCode: 500,
    error: { message: `no plan for ${MEMBER.userId}` },
  });
}

it("names a deleted member in no error the Overview had read before the erasure", async () => {
  serveEvents([]);
  await requestLogs.append(failed(5));
  expect(await journal()).toContain(MEMBER.userId);

  await onUserDeleted(MEMBER);

  expect(await journal()).not.toContain(MEMBER.userId);
  await vi.advanceTimersByTimeAsync(MS_PER_MINUTE);
  expect(await journal()).not.toContain(MEMBER.userId);
});

it("names a deleted member in no error of a read that began before the erasure and ended after it", async () => {
  serveEvents([]);
  await requestLogs.append(failed(5));
  const { promise: slowness, resolve: endReads } =
    Promise.withResolvers<void>();
  const slowLogs: SampleSource = {
    samples: async (filters) => {
      const rows = await requestLogs.samples(filters);
      await slowness;
      return rows;
    },
  };
  const underway = journal(slowLogs);
  await vi.advanceTimersByTimeAsync(1_000);

  await onUserDeleted(MEMBER);
  endReads();
  expect(await underway).toContain(MEMBER.userId);

  expect(await journal(slowLogs)).not.toContain(MEMBER.userId);
  await vi.advanceTimersByTimeAsync(MS_PER_MINUTE);
  expect(await journal(slowLogs)).not.toContain(MEMBER.userId);
});

it("names a deleted member in no error the Overview read between the two passes of the erasure", async () => {
  serveEvents([], [20_000]);
  await requestLogs.append(failed(0));
  await vi.advanceTimersByTimeAsync(15_000);
  await onUserDeleted(MEMBER);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await journal()).toContain(MEMBER.userId);

  await vi.advanceTimersByTimeAsync(MS_PER_MINUTE);

  expect(await journal()).not.toContain(MEMBER.userId);
});

it("names a deleted member in no example of a route opened just before the erasure", async () => {
  vi.spyOn(RouteModel.prototype, "getByRoute").mockResolvedValue(undefined);
  registerRoutes(routeHandler("post", "/api/members/:id"));
  serveEvents([]);
  await requestLogs.append(logged("url", LOGS.url));
  const models = {
    logs: requestLogs,
    stats: routeStatistics,
    routes: GetModel(RouteModel),
  };
  const contract = async () => {
    vi.advanceTimersByTime(1);
    const detail = await getRouteDetail(models, "POST /api/members/:id");
    return JSON.stringify(detail?.contract);
  };
  expect(await contract()).toContain(MEMBER.userId);

  await onUserDeleted(MEMBER);

  expect(await contract()).not.toContain(MEMBER.userId);
  unregisterRoutes();
});

it("names a deleted member in no message of a route read while the erasure ran, then refreshed", async () => {
  vi.spyOn(RouteModel.prototype, "getByRoute").mockResolvedValue(undefined);
  registerRoutes(routeHandler("post", "/api/members/:id"));
  serveEvents([]);
  await requestLogs.append(failed(30));
  const { promise: slowness, resolve: endReads } =
    Promise.withResolvers<void>();
  const samples = requestLogs.samples.bind(requestLogs);
  const slowReads = vi
    .spyOn(requestLogs, "samples")
    .mockImplementation(async (filters) => {
      const rows = await samples(filters);
      await slowness;
      return rows;
    });
  const models = {
    logs: requestLogs,
    stats: routeStatistics,
    routes: GetModel(RouteModel),
  };
  const messages = async () => {
    const detail = await getRouteDetail(models, "POST /api/members/:id");
    return JSON.stringify(detail?.contract.statuses);
  };
  const underway = messages();
  await vi.advanceTimersByTimeAsync(1_000);

  await onUserDeleted(MEMBER);
  endReads();
  expect(await underway).toContain(MEMBER.userId);

  for (let refresh = 0; refresh < 4; refresh += 1) {
    expect(await messages()).not.toContain(MEMBER.userId);
    await vi.advanceTimersByTimeAsync(20_000);
  }
  slowReads.mockRestore();
  unregisterRoutes();
});

/** Loses every message between instances. */
function loseMessages(): void {
  ImplementInterface(
    { PublishMessage },
    { PublishMessage: () => Promise.reject(new Error("the broker stopped")) },
  );
}

/** Carries the messages between instances, and returns those it carried. */
function serveMessages(): RealtimeMessage[] {
  const carried: RealtimeMessage[] = [];
  const handlers = new Map<string, [string, RealtimeMessageHandler]>();
  ImplementInterface(
    {
      PublishMessage,
      internal: { SubscribeMessage: realtime.SubscribeMessage },
    },
    {
      PublishMessage: (
        topic: string,
        type: string,
        options?: PublishMessageOptions,
      ) => {
        const message = { topic, type, ts: Date.now(), ...options };
        carried.push(message);
        for (const [subscribed, handler] of handlers.values()) {
          if (subscribed === topic) handler(message);
        }
        return Promise.resolve();
      },
      internal: {
        SubscribeMessage: {
          register: (id, topic, handler) => {
            handlers.set(id, [topic, handler]);
          },
          unregister: (id) => {
            handlers.delete(id);
          },
        },
      },
    },
  );
  return carried;
}

/** Another instance on the same stores, and its journal of incidents as text. */
async function startOtherInstance() {
  vi.resetModules();
  const other = {
    ...(await import("@/db")),
    ...(await import("@/services/request-log/erasure")),
    ...(await import("@/services/activity")),
  };
  const journal = async () =>
    JSON.stringify(
      await other.getActivity(
        {
          logs: other.requestLogs,
          routes: { getAll: () => Promise.resolve([]) },
        },
        null,
      ),
    );
  other.startErasures();
  return {
    journal,
    stop: other.stopErasures,
    erasures: other.MemberErasureModel.prototype,
  };
}

it("has the other instances drop the errors they read, without telling them who was deleted", async () => {
  const carried = serveMessages();
  serveEvents([]);
  const other = await startOtherInstance();
  await requestLogs.append(failed(5));
  expect(await other.journal()).toContain(MEMBER.userId);

  await onUserDeleted(MEMBER);

  expect(await other.journal()).not.toContain(MEMBER.userId);
  expect(JSON.stringify(carried)).not.toMatch(/user-42|jane/);
  other.stop();
});

it("has the other instances drop them within a minute when no message reaches them", async () => {
  loseMessages();
  serveEvents([]);
  const other = await startOtherInstance();
  await requestLogs.append(failed(5));
  expect(await other.journal()).toContain(MEMBER.userId);

  await onUserDeleted(MEMBER);
  await vi.advanceTimersByTimeAsync(MS_PER_MINUTE);

  expect(await other.journal()).not.toContain(MEMBER.userId);
  other.stop();
});

it("has another instance drop them when it could not read the erasure while it lasted", async () => {
  loseMessages();
  serveEvents([]);
  const other = await startOtherInstance();
  await requestLogs.append(failed(5));
  expect(await other.journal()).toContain(MEMBER.userId);
  const reads = vi
    .spyOn(other.erasures, "getAll")
    .mockRejectedValue(new Error("the database stopped"));

  await onUserDeleted(MEMBER);
  await vi.advanceTimersByTimeAsync(MS_PER_MINUTE);
  reads.mockRestore();
  await vi.advanceTimersByTimeAsync(INSTANCE_SYNC_MS);

  expect(await other.journal()).not.toContain(MEMBER.userId);
  other.stop();
});
