import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  getRegisteredRouteHandlers,
  UnregisterRoute,
} from "@antelopejs/interface-api";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import {
  getRouteInspection,
  inferredTypeOf,
  type RouteInspection,
} from "@/services/introspection";
import { documentParameters } from "@/services/route-contract";
import {
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

const IMPORTS = `
import { Controller, Get, HTTPResult, MultiParameter, Parameter, PartialController, Transform } from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { AuthUser, IfAuthUser } from "@antelopejs/interface-dms/auth";
`;

/** The names SWC gives the decorator helpers of TypeScript. */
function asSwcBuild(code: string): string {
  return code.replaceAll(/\b__(decorate|param|metadata)\b/g, "_ts_$1");
}

/**
 * Compiles the controllers of `source` as a module's build does, loads them,
 * and returns the inspection of each route they register, by handler name.
 */
function inspectControllers(
  source: string,
  build: (code: string) => string = (code) => code,
): Map<string, RouteInspection> {
  const directory = mkdtempSync(join(tmpdir(), "controllers-"));
  const file = join(directory, "controllers.js");
  const known = new Set(getRegisteredRouteHandlers().map(({ id }) => id));
  const added = () =>
    getRegisteredRouteHandlers().filter(({ id }) => !known.has(id));
  try {
    symlinkSync(resolve("node_modules"), join(directory, "node_modules"));
    const { outputText } = transpileModule(IMPORTS + source, {
      compilerOptions: {
        module: ModuleKind.CommonJS,
        target: ScriptTarget.ES2022,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    });
    writeFileSync(file, build(outputText));
    createRequire(file)(file);
    return new Map(
      added().flatMap(({ id }) => {
        const inspection = getRouteInspection(id);
        return inspection ? [[inspection.callbackName, inspection]] : [];
      }),
    );
  } finally {
    for (const { id } of added()) UnregisterRoute(Number(id));
    rmSync(directory, { recursive: true });
  }
}

describe("the guard on the class of a controller", () => {
  it("guards the routes of the controllers that extend it", () => {
    const routes = inspectControllers(`
@AuthUser()
export class Secured extends Controller("/secured") {
  @Get() own() {}
}
export class Child extends Secured.extend("child") {
  @Get() inherited() {}
}
export class Partial extends PartialController(Secured) {
  @Get() partial() {}
}
export class Open extends Controller("/open") {
  @Get() open() {}
}`);
    const guards = [...routes].map(([name, { authGuards }]) => [
      name,
      authGuards,
    ]);
    expect(guards).toEqual([
      ["own", ["AuthUser"]],
      ["inherited", ["Auth"]],
      ["partial", ["Auth"]],
      ["open", []],
    ]);
  });

  it("is none when it only reads the session a request may have", () => {
    const routes = inspectControllers(`
@IfAuthUser()
export class Greeting extends Controller("/greeting") {
  @Get() greet() {}
}`);
    expect(routes.get("greet")?.authGuards).toEqual([]);
  });
});

describe("the decorators read from the source of a controller", () => {
  it("survive a quote, a bracket or a comment among the arguments before them", () => {
    const routes = inspectControllers(`
const strip = (pattern: RegExp) => (_context: unknown, value: unknown) => String(value).replace(pattern, "");
@AuthUser()
export class Search extends Controller("/search") {
  @Get() quoted(@Parameter("q", "query") @Transform(strip(/["(]/g)) q: string) {}
  @Get() commented(@Parameter("r", "query") @Transform((_context, value) => {
    // it isn't cut
    return \`\${"\`"}\${Number(value) / 2}\`;
  }) r: string) {}
  @Get() after(@Parameter("page", "query") page: string) {}
}`);
    expect(
      [...routes.values()].map(({ parameters, authGuards }) => [
        parameters[0]?.name,
        ...authGuards,
      ]),
    ).toEqual([
      ["q", "AuthUser"],
      ["r", "AuthUser"],
      ["page", "AuthUser"],
    ]);
  });

  it("are found for a class whose name holds a dollar sign", () => {
    const routes = inspectControllers(`
export class Money$ extends Controller("/money") {
  @Get() convert(@Parameter("currency", "query") currency: string) {}
}`);
    expect(routes.get("convert")?.parameters[0]?.name).toBe("currency");
  });
});

describe("a build whose decorators cannot be read", () => {
  it("still lists a handler or a property named like a member of every object", () => {
    const routes = inspectControllers(
      `
export class Labels extends Controller("/labels") {
  @Parameter("locale", "query") declare valueOf: () => string;
  @Get() toString() { return "labels"; }
}`,
      asSwcBuild,
    );
    expect(routes.get("toString")).toMatchObject({
      location: "/labels/toString",
      properties: [{ key: "valueOf" }],
    });
  });
});

describe("the parameters a handler declares", () => {
  it("are named whichever side of @Parameter their @Transform is on", () => {
    const routes = inspectControllers(`
const toNumber = (_context: unknown, value: unknown) => Number(value);
export class Items extends Controller("/items") {
  @Get(":id") before(@Transform(toNumber) @Parameter("id") id: number) {}
  @Get(":id/after") after(@Parameter("id") @Transform(toNumber) id: number) {}
}`);
    const id = { name: "id", source: "param", inferredType: "number" };
    expect(
      [...routes.values()].map(({ parameters }) => parameters),
    ).toMatchObject([[id], [id]]);
  });

  it("stay strings when declared so, whatever their last value looks like", () => {
    const routes = inspectControllers(`
export class Zips extends Controller("/zips") {
  @Get(":zip") find(@Parameter("zip") zip: string, @Parameter("page", "query") page: string | true | undefined) {}
}`);
    const inspection = routes.get("find");
    if (!inspection) throw new Error("no route");
    const typesFor = (zip: string) =>
      documentParameters(
        inspection,
        [{ pathParams: { zip }, query: { page: "2" }, requestHeaders: {} }],
        [],
      ).map(({ name, type }) => [name, type]);
    expect(typesFor("1000")).toEqual([
      ["zip", "string"],
      ["page", "number"],
    ]);
    expect(typesFor("2026-10-09")).toContainEqual(["zip", "date"]);
  });

  it("read every value of a query parameter without a source", () => {
    const routes = inspectControllers(`
export class Search extends Controller("/search") {
  @Get() tagged(@MultiParameter("tag") tags: string[], @MultiParameter("x-tag", "header") headers: string[]) {}
}`);
    expect(routes.get("tagged")?.parameters).toMatchObject([
      { name: "tag", source: "query", multi: true },
      { name: "x-tag", source: "header", multi: true },
    ]);
  });
});

describe("the errors a handler answers", () => {
  function errorsOf(body: string): string[] {
    const routes = inspectControllers(`
export class Orders extends Controller("/orders") {
  @Get() async handle(order: any) {
    ${body}
  }
}`);
    const codes = routes.get("handle")?.errorCodes ?? [];
    return codes.map(({ status, reason }) => `${status}: ${reason}`);
  }

  it.each([
    [`assert(order, 404, "No order");`, "404: No order"],
    [`assert(Number.isInteger(order.id), 400, "Bad id");`, "400: Bad id"],
    [`assert(order.has("a", 1), 409, { error: "Taken" });`, "409: Taken"],
    [`throw new HTTPResult(400, "Can't refund");`, "400: Can't refund"],
    [`throw new HTTPResult(400, 'Can\\'t refund');`, "400: Can't refund"],
    [
      "throw new HTTPResult(404, `No order ${order.id}`);",
      "404: No order ${order.id}",
    ],
    [`throw new HTTPResult(500);`, "500: null"],
  ])("reads the status and the whole reason of %s", (body, error) => {
    expect(errorsOf(body)).toEqual([error]);
  });

  it("are none of those a comment or a text names", () => {
    const body = `
    // assert(order, 403, "Not yours")
    /* throw new HTTPResult(410, "Gone") */
    return "answers new HTTPResult(418, 'Teapot')";`;
    expect(errorsOf(body)).toEqual([]);
  });
});

describe("the middleware of a route", () => {
  afterEach(unregisterRoutes);

  it.each([
    ["any", "/api", "/api/orders", true],
    ["*", "/api", "/api/orders", true],
    ["", "/api", "/api/orders", true],
    ["ANY", "/api", "/api/orders", true],
    ["post", "/api", "/api/orders", false],
    ["any", "/api/:id", "/api/orders/list", true],
    ["any", "/api/orders", "/api", false],
    ["any", "/docs/v-:major", "/docs/v-2/list", true],
    ["any", "/docs/v-:major", "/docs/about", false],
    ["any", "/files/:name.txt", "/files/a.b.txt", false],
    ["any", "/::all", "/orders", true],
    ["any", "/::all", "/", false],
    ["any", "/::all/admin", "/shop/eu/admin", true],
    ["any", "/::all/admin", "/shop/eu/admin/list", false],
    ["any", "/::all/admin", "/admin", false],
  ])("on '%s' %s for GET %s: %s, as the router runs it", (...row) => {
    const [method, location, route, runs] = row;
    const [, id = ""] = registerRoutes(
      routeHandler(method, location, {
        mode: "prefix",
        callback: function requireAuth() {},
      }),
      routeHandler("get", route),
    );
    expect(getRouteInspection(id)?.authGuards).toEqual(
      runs ? ["requireAuth"] : [],
    );
  });
});

describe("inferredTypeOf", () => {
  it("maps the classes a parameter can declare", () => {
    expect(inferredTypeOf("Number", "param")).toBe("number");
    expect(inferredTypeOf("Boolean", "param")).toBe("boolean");
    expect(inferredTypeOf("Buffer", "param")).toBe("buffer");
    expect(inferredTypeOf("Object", "param")).toBe("object");
  });

  it("reads a string for a missing or unknown class", () => {
    expect(inferredTypeOf(null, "param")).toBe("string");
    expect(inferredTypeOf("Date", "param")).toBe("string");
  });

  it("reads a string for a query parameter, whose value is text or a bare flag", () => {
    expect(inferredTypeOf("Object", "query")).toBe("string");
    expect(inferredTypeOf("String", "query")).toBe("string");
  });

  it("reads a string for a class named like an Object member", () => {
    for (const name of ["constructor", "toString", "valueOf", "__proto__"]) {
      expect(inferredTypeOf(name, "param")).toBe("string");
    }
  });
});
