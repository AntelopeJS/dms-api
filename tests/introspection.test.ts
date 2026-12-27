import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  getRegisteredRouteHandlers,
  UnregisterRoute,
} from "@antelopejs/interface-api";
import { ModuleKind, ScriptTarget, transpileModule } from "typescript";
import { describe, expect, it } from "vitest";
import {
  getRouteInspection,
  inferredTypeOf,
  type RouteInspection,
} from "@/services/introspection";

const IMPORTS = `
import { Controller, Get, MultiParameter, Parameter, PartialController, Transform } from "@antelopejs/interface-api";
import { AuthUser, IfAuthUser } from "@antelopejs/interface-dms/auth";
`;

/**
 * Compiles the controllers of `source` as a module's build does, loads them,
 * and returns the inspection of each route they register, by handler name.
 */
function inspectControllers(source: string): Map<string, RouteInspection> {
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
    writeFileSync(file, outputText);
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
