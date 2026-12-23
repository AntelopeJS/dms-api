import { HTTPResult } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import { RunQuery } from "@antelopejs/interface-database/query";
import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import { internal } from "@antelopejs/interface-event-store";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestLogs } from "@/db";
import { PSEUDONYMISED } from "@/db/models/request_log.erasure";
import type { RequestLog } from "@/db/tables/request_log.table";
import { onUserDeleted } from "@/index";
import {
  drainCaptures,
  resolveRequestRoute,
} from "@/services/request-log/capture";
import { startErasures, stopErasures } from "@/services/request-log/erasure";
import { MS_PER_HOUR } from "@/types";
import { received } from "./helpers/capture";
import { serveTable } from "./helpers/database";
import { serveEvents } from "./helpers/events";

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
    uri: resolveRequestRoute("GET", LONG_PATH).uri,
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
