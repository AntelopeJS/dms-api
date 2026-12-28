import type { RouteHandler } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import { ListModules } from "@antelopejs/interface-core/modules";
import {
  GetModel,
  RegisterSchema,
} from "@antelopejs/interface-database-decorators";
import { GetApiBaseUrl } from "@antelopejs/interface-dms/api-base-url";
import { User } from "@antelopejs/interface-dms/auth/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setConfig } from "@/config";
import { requestLogs, RouteModel, routeStatistics } from "@/db";
import { ApiSettings } from "@/db/tables/api_settings.table";
import type { RequestLog } from "@/db/tables/request_log.table";
import { RoutesController } from "@/routes/routes";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { resolveRequestRoute } from "@/services/request-log/capture";
import { mapPathParams } from "@/services/request-log/path-params";
import { getRouteDetail } from "@/services/route-catalog";
import { loadSettings } from "@/services/settings";
import { forgetRecentScan } from "@/services/traffic";
import { MS_PER_DAY, MS_PER_MINUTE, SCHEMA_NAME } from "@/types";
import { serveTable } from "./helpers/database";
import { serveEvents } from "./helpers/events";
import {
  registeredRoute,
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

beforeEach(async () => {
  await RegisterSchema(SCHEMA_NAME);
  clearAggregateCache();
  forgetRecentScan();
  vi.spyOn(RouteModel.prototype, "getByRoute").mockResolvedValue(undefined);
});

afterEach(unregisterRoutes);

type Call = Partial<RequestLog> & Pick<RequestLog, "method" | "rawPath">;

/** What a log holds of a call without a body that went well. */
const ANSWERED = {
  query: {},
  requestHeaders: {},
  requestBodyTruncated: false,
  statusCode: 200,
  responseTimeMs: 5,
  responseHeaders: {},
  responseBodyTruncated: false,
  redactions: { query: 0, requestBody: 0, responseBody: 0, headers: [] },
};

/** The log of a call the route `id` answered, as the capture names its route. */
function logOf(id: string, call: Call, index: number): RequestLog {
  const { method, rawPath } = call;
  const route = resolveRequestRoute(method, rawPath, registeredRoute(id));
  const pathParams: Record<string, string> = {};
  mapPathParams(route.uri, rawPath, (name, value) => {
    pathParams[name] = value;
    return value;
  });
  return {
    _id: `log-${index}`,
    timestamp: new Date(Date.now() - 60_000),
    uri: route.uri,
    routeMethod: route.routeMethod,
    pathParams,
    ...ANSWERED,
    ...call,
  };
}

/** The detail of the route `handler` serves, after `calls` reached it. */
async function detailAfter(handler: RouteHandler, ...calls: Call[]) {
  const [id = ""] = registerRoutes(handler);
  serveEvents();
  await Promise.all(
    calls.map((call, index) => requestLogs.append(logOf(id, call, index))),
  );
  const detail = await getRouteDetail(
    {
      logs: requestLogs,
      stats: routeStatistics,
      routes: GetModel(RouteModel),
    },
    `${handler.method} ${handler.location}`,
  );
  if (!detail) throw new Error(`no detail of ${handler.location}`);
  return detail;
}

describe("the traffic a route's contract is read from", () => {
  it("counts every method a route on any method answered, its 401s included", async () => {
    const rawPath = "/webhooks/stripe";
    const { contract, auth } = await detailAfter(
      routeHandler("any", rawPath),
      { method: "POST", rawPath, requestBody: '{"type":"paid"}' },
      { method: "PUT", rawPath, statusCode: 401 },
    );
    expect(contract.total).toBe(2);
    expect(contract.exampleBody).toEqual({ type: "paid" });
    expect(auth).toMatchObject({ status: "probable", unauthorized: 1 });
  });

  it("is found for a route registered on the method *", async () => {
    const rawPath = "/hook";
    const { contract } = await detailAfter(routeHandler("*", rawPath), {
      method: "POST",
      rawPath,
    });
    expect(contract.total).toBe(1);
  });

  it("describes the items of a body that is a list", async () => {
    const rawPath = "/api/lines";
    const { contract } = await detailAfter(routeHandler("post", rawPath), {
      method: "POST",
      rawPath,
      requestBody: '[{"sku":"A"},{"sku":"A"}]',
    });
    expect(contract.exampleBody).toEqual([{ sku: "A" }, { sku: "A" }]);
    expect(contract.bodyFields).toEqual([
      { name: "sku", types: ["string"], required: true, example: "A" },
    ]);
  });

  it("shows the digits of an integer past 2^53 in the example response", async () => {
    const rawPath = "/api/orders";
    const { contract } = await detailAfter(routeHandler("get", rawPath), {
      method: "GET",
      rawPath,
      responseBody: '{"id":12345678901234567890}',
    });
    expect(contract.exampleResponse?.body).toBe(
      '{\n  "id": 12345678901234567890\n}',
    );
    expect(contract.responseFields[0]?.types).toEqual(["number"]);
  });

  it.each([
    ["/files/::path", "/files/a/b.txt", { path: "a/b.txt" }],
    [
      "/invoices/file-:id.:ext",
      "/invoices/file-42.pdf",
      { id: "42", ext: "pdf" },
    ],
    ["/users/:user_id", "/users/7_id", { user: "7" }],
  ])(
    "names the parameters of %s as its calls do",
    async (location, rawPath, values) => {
      const { pathParams, parameters } = await detailAfter(
        routeHandler("get", location),
        { method: "GET", rawPath },
      );
      expect(pathParams).toEqual(Object.keys(values));
      expect(
        Object.fromEntries(
          parameters.map(({ name, example }) => [name, example]),
        ),
      ).toEqual(values);
    },
  );

  it("counts a HEAD the GET handler served", async () => {
    const rawPath = "/api/orders";
    const { contract } = await detailAfter(routeHandler("get", rawPath), {
      method: "HEAD",
      rawPath,
    });
    expect(contract.total).toBe(1);
  });
});

const REFRESH_MS = 16_000;
const ORDERS = "/api/orders";
const LINES = "/api/lines";

/** The log of a call `agoMs` ago. */
function callOf(agoMs: number, fields: Partial<RequestLog> = {}): RequestLog {
  const timestamp = new Date(Date.now() - agoMs);
  const uri = fields.uri ?? ORDERS;
  return {
    _id: `${uri} ${timestamp.getTime()}`,
    timestamp,
    method: "GET",
    uri,
    rawPath: uri,
    pathParams: {},
    ...ANSWERED,
    ...fields,
  };
}

/** A call an hour over the last `days` days, the last one half an hour ago. */
function hourly(days: number, fields?: Partial<RequestLog>): RequestLog[] {
  return Array.from({ length: days * 24 }, (_, index) =>
    callOf((index + 0.5) * 60 * MS_PER_MINUTE, fields),
  );
}

/** Serves `logs` alone, each readable after its delay, and returns the store. */
async function store(logs: RequestLog[], delaysMs?: number[]) {
  const stored = serveEvents([], delaysMs);
  await Promise.all(logs.map((log) => requestLogs.append(log)));
  return stored;
}

async function open(path = ORDERS) {
  const detail = await getRouteDetail(
    {
      logs: requestLogs,
      stats: routeStatistics,
      routes: GetModel(RouteModel),
    },
    `GET ${path}`,
  );
  if (!detail) throw new Error(`no detail of ${path}`);
  return detail;
}

async function refresh(path?: string) {
  await vi.advanceTimersByTimeAsync(REFRESH_MS);
  return open(path);
}

/** How many requests each scan of a route, whole or of its end, returned. */
function watchScans(): number[] {
  const read: number[] = [];
  const samples = requestLogs.samples.bind(requestLogs);
  vi.spyOn(requestLogs, "samples").mockImplementation(async (filters) => {
    const rows = await samples(filters);
    read.push(rows.length);
    return rows;
  });
  return read;
}

function openedAt10(): void {
  vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00.000Z") });
  registerRoutes(routeHandler("get", ORDERS), routeHandler("get", LINES));
}

function closed(): void {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setConfig();
}

describe("the refreshed contract of an open route", () => {
  beforeEach(openedAt10);
  afterEach(closed);

  it("counts a first 401 and a new error message, reading the new calls alone", async () => {
    await store(hourly(9));
    const read = watchScans();
    expect((await open()).auth.status).toBe("unknown");

    await requestLogs.append(callOf(0, { statusCode: 401 }));
    await requestLogs.append(
      callOf(1, { statusCode: 500, error: { message: "no stock" } }),
    );
    const refreshed = await refresh();
    clearAggregateCache();
    forgetRecentScan();
    const readAnew = await open();

    expect(refreshed.auth).toMatchObject({
      status: "probable",
      unauthorized: 1,
    });
    expect(refreshed.contract.statuses).toMatchObject([
      { status: 200, count: 7 * 24 },
      { status: 401, count: 1 },
      { status: 500, count: 1, message: "no stock" },
    ]);
    expect(refreshed).toEqual(readAnew);
    expect(read).toEqual([7 * 24, 2, 7 * 24 + 2]);
  });

  it("drops the calls that leave the 7 days", async () => {
    const leaving = 7 * MS_PER_DAY - REFRESH_MS / 2;
    await store([callOf(leaving, { statusCode: 500 }), callOf(MS_PER_DAY)]);
    expect((await open()).contract.total).toBe(2);
    expect((await refresh()).contract.statuses).toMatchObject([
      { status: 200, count: 1 },
    ]);
  });

  it("counts a call an outage of the database stored 90 seconds late", async () => {
    await store([callOf(MS_PER_DAY), callOf(0)], [0, 90_000]);
    expect((await open()).contract.total).toBe(1);
    for (let elapsed = REFRESH_MS; elapsed < 90_000; elapsed += REFRESH_MS) {
      expect((await refresh()).contract.total).toBe(1);
    }
    expect((await refresh()).contract.total).toBe(2);
  });

  it("shows, under a log retention of less than 7 days, what the nightly purge left", async () => {
    const stored = await store(hourly(7));
    await open();
    setConfig({ requestLogRetention: 3 * MS_PER_DAY });
    expect((await refresh()).contract.total).toBe(7 * 24);

    stored.splice(3 * 24);
    expect((await refresh()).contract.total).toBe(3 * 24);
  });
});

describe("the week of calls kept for an open route", () => {
  beforeEach(openedAt10);
  afterEach(closed);

  it("serves two viewers from one read, apart from another route's", async () => {
    await store([...hourly(7), ...hourly(2, { uri: LINES, statusCode: 404 })]);
    await Promise.all([open(), open(LINES)]);
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    const read = watchScans();
    const [first, second, other] = await Promise.all([
      open(),
      open(),
      open(LINES),
    ]);
    expect(read).toEqual([0, 0]);
    expect(second).toEqual(first);
    expect(first.contract.total).toBe(7 * 24);
    expect(other.contract.statuses).toMatchObject([{ status: 404, count: 48 }]);
  });

  it("is released once nobody read the route for some minutes", async () => {
    await store(hourly(7));
    const read = watchScans();
    await open();
    for (let minutes = 0; minutes < 10; minutes += 1) {
      await vi.advanceTimersByTimeAsync(MS_PER_MINUTE);
      await open();
    }
    expect(read.slice(1)).toEqual(Array.from({ length: 10 }, () => 0));
    await vi.advanceTimersByTimeAsync(5 * MS_PER_MINUTE);
    await open();
    expect(read.at(-1)).toBe(7 * 24);
  });

  it("is bounded to 200,000 calls of all the routes, the last ones read first", async () => {
    const users = "/api/users";
    const huge = "/api/huge";
    registerRoutes(routeHandler("get", users), routeHandler("get", huge));
    await store([]);
    const read: string[] = [];
    vi.spyOn(requestLogs, "samples").mockImplementation(
      ({ uri = "", since = new Date() }) => {
        const isWhole = Date.now() - since.getTime() === 7 * MS_PER_DAY;
        if (!isWhole) return Promise.resolve([]);
        read.push(uri);
        const { method, statusCode, timestamp } = callOf(MS_PER_DAY);
        const sample = { timestamp, method, uri, statusCode };
        const length = uri === huge ? 200_001 : 80_000;
        return Promise.resolve(
          Array.from({ length }, () => ({ ...sample, responseTimeMs: 5 })),
        );
      },
    );
    for (const path of [ORDERS, LINES, ORDERS, users, huge, ORDERS, users]) {
      await refresh(path);
    }
    expect(read).toEqual([ORDERS, LINES, users, huge]);
    await refresh(LINES);
    expect(read.at(-1)).toBe(LINES);
  });
});

describe("the detail of a route", () => {
  it("says whether its calls are captured", async () => {
    serveEvents();
    ImplementInterface(
      { GetApiBaseUrl, ListModules },
      {
        GetApiBaseUrl: () => Promise.resolve(undefined),
        ListModules: () => Promise.resolve([]),
      },
    );
    await serveTable("routes");
    vi.spyOn(routeStatistics, "getAll").mockResolvedValue([]);
    await loadSettings({
      getSingleton: () =>
        Promise.resolve(Object.assign(new ApiSettings(), { scope: "all" })),
    });
    registerRoutes(
      routeHandler("get", "/api/orders"),
      routeHandler("get", "/api/auth/me"),
    );
    const controller = new RoutesController();
    const captured = async (route: string) =>
      (await controller.getDetail(new User(), route)).captured;
    expect(await captured("GET /api/orders")).toBe(true);
    expect(await captured("GET /api/auth/me")).toBe(false);
  });
});
