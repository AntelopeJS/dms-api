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
import { requestLogs, RouteModel, routeStatistics } from "@/db";
import { ApiSettings } from "@/db/tables/api_settings.table";
import type { RequestLog } from "@/db/tables/request_log.table";
import { RoutesController } from "@/routes/routes";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { resolveRequestRoute } from "@/services/request-log/capture";
import { mapPathParams } from "@/services/request-log/path-params";
import { getRouteDetail } from "@/services/route-catalog";
import { loadSettings } from "@/services/settings";
import { SCHEMA_NAME } from "@/types";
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
  vi.spyOn(RouteModel.prototype, "getByRoute").mockResolvedValue(undefined);
});

afterEach(unregisterRoutes);

type Call = Partial<RequestLog> & Pick<RequestLog, "method" | "rawPath">;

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
    query: {},
    requestHeaders: {},
    requestBodyTruncated: false,
    statusCode: 200,
    responseTimeMs: 5,
    responseHeaders: {},
    responseBodyTruncated: false,
    redactions: { query: 0, requestBody: 0, responseBody: 0, headers: [] },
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
