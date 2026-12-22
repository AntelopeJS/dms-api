import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestLogs } from "@/db";
import type { RequestLog } from "@/db/tables/request_log.table";
import { onUserDeleted } from "@/index";
import { resolveRequestRoute } from "@/services/request-log/capture";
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

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00.000Z") });
});

afterEach(() => {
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
});
