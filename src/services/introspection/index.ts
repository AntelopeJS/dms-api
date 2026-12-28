import {
  type ComputedParameter,
  getRegisteredRouteHandlers,
  type RouteHandler,
  type RouteHandlerMode,
} from "@antelopejs/interface-api";
import { isFunction, isRecord } from "@/guards";
import { segmentMatches } from "../request-log/path-params";
import { isAuthMiddleware } from "./auth";
import {
  type ControllerDecorators,
  controllerDecorators,
  type DecoratedParameter,
  isAuthDecorator,
} from "./decorators";
import { type InferredErrorCode, probeHandlerErrors } from "./errors";
import {
  type InferredType,
  type ParameterSource,
  probeProperty,
  probeProvider,
} from "./probe";

export type { InferredType, ParameterSource };

interface ParameterInfo {
  index: number;
  name: string | null;
  source: ParameterSource;
  multi: boolean;
  inferredType: InferredType;
  /** Declared `string` in the handler, not only assumed to be one. */
  isDeclaredString?: boolean;
  modifierCount: number;
  /** The decorator that declared it, when the compiled source names it. */
  decorator?: string;
  rawProviderSource?: string;
  hint?: string;
}

interface PropertyInfo {
  key: string;
  decorator: string;
  modifierCount: number;
  rawProviderSource?: string;
  hint?: string;
}

type MiddlewareMode = "prefix" | "postfix" | "monitor";

export interface MiddlewareInfo {
  id: string;
  mode: MiddlewareMode;
  location: string;
  method: string;
  callbackName: string;
  priority?: number;
  isAuth: boolean;
}

export interface RouteInspection {
  id: string;
  location: string;
  method: string;
  mode: RouteHandlerMode;
  callbackName: string;
  /** Class name of the controller declaring the handler, when it has one. */
  controllerName: string | null;
  /** Module that registered the route, when the runtime could tell. */
  module: string | null;
  priority?: number;
  parameters: ParameterInfo[];
  properties: PropertyInfo[];
  applicableMiddleware: MiddlewareInfo[];
  errorCodes: InferredErrorCode[];
  /**
   * The authentication guards found around the handler: auth middleware
   * before it, guard decorators on its parameters, its class or members.
   */
  authGuards: string[];
}

const MIDDLEWARE_MODES: readonly MiddlewareMode[] = [
  "prefix",
  "postfix",
  "monitor",
];

function isMiddlewareMode(mode: RouteHandlerMode): mode is MiddlewareMode {
  return MIDDLEWARE_MODES.some((middlewareMode) => middlewareMode === mode);
}

const PARAMETER_SOURCES: readonly ParameterSource[] = [
  "param",
  "query",
  "header",
];

function isParameterSource(source: string): source is ParameterSource {
  return PARAMETER_SOURCES.some(
    (parameterSource) => parameterSource === source,
  );
}

const DECLARED_TYPES = new Map<string, InferredType>([
  ["String", "string"],
  ["Number", "number"],
  ["Boolean", "boolean"],
  ["Object", "object"],
  ["Buffer", "buffer"],
]);

/**
 * The type a decorated parameter declares by its class name; a string when
 * unknown. A query parameter is always a string: its value is text or a bare
 * flag, which the compiler records as `Object`.
 */
export function inferredTypeOf(
  typeName: string | null,
  source: ParameterSource,
): InferredType {
  if (source === "query") return "string";
  return DECLARED_TYPES.get(typeName ?? "") ?? "string";
}

/**
 * What a decorator says about its parameter, over what its provider showed:
 * the stock @Parameter keeps its name in a closure, and a provider crossing a
 * module boundary is a proxy whose source is unreadable.
 */
function declaredParameter(
  decorated: DecoratedParameter,
): Partial<ParameterInfo> | undefined {
  if (isAuthDecorator(decorated.decorator)) {
    return {
      source: "auth",
      inferredType: "object",
      hint: decorated.decorator,
    };
  }
  if (
    decorated.decorator !== "Parameter" &&
    decorated.decorator !== "MultiParameter"
  ) {
    return undefined;
  }
  const multi = decorated.decorator === "MultiParameter";
  const [name, source = multi ? "query" : "param"] = decorated.args;
  if (!name || !source || !isParameterSource(source)) return undefined;
  return {
    name,
    source,
    multi,
    inferredType: multi ? "object" : inferredTypeOf(decorated.type, source),
    isDeclaredString: decorated.type === "String",
  };
}

function inspectParameter(
  param: ComputedParameter | null,
  index: number,
  decorated: DecoratedParameter[],
): ParameterInfo {
  const probed = probeProvider(param);
  const declaring = decorated.find((entry) => declaredParameter(entry));
  const info: ParameterInfo = {
    index,
    name: probed.name,
    source: probed.source,
    multi: probed.multi,
    inferredType: probed.inferredType,
    modifierCount: param?.modifiers.length ?? 0,
    decorator: (declaring ?? decorated[0])?.decorator,
    rawProviderSource: probed.rawProviderSource,
    hint: probed.hint,
  };
  const declared = declaring && declaredParameter(declaring);
  return declared
    ? { ...info, ...declared, rawProviderSource: undefined }
    : info;
}

/** The entry `record` itself holds: a handler may be named `toString`. */
function ownEntry<T>(
  record: Record<string, T> | undefined,
  key: string,
): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function inspectProperties(
  properties: Record<string, ComputedParameter>,
  decorators: ControllerDecorators | undefined,
): PropertyInfo[] {
  return Object.entries(properties).map(([key, param]) => {
    const probed = probeProperty(param);
    const guard = ownEntry(decorators?.propertyDecorators, key)?.find(
      isAuthDecorator,
    );
    return {
      key,
      decorator: guard ?? probed.decorator,
      modifierCount: param.modifiers.length,
      rawProviderSource: guard ? undefined : probed.rawProviderSource,
      hint: probed.hint,
    };
  });
}

/** The method a middleware runs on as the router reads it: `*` and none are `any`. */
function middlewareMethod(method: string): string {
  const name = method.toLowerCase();
  return name === "" || name === "*" ? "any" : name;
}

/**
 * Whether a middleware runs on a route. The router runs one registered at
 * `/foo/bar` on every path that begins with `/foo/bar`, for its method or any.
 */
function middlewareMatches(
  middleware: Pick<RouteHandler, "location" | "method">,
  routeLocation: string,
  routeMethod: string,
): boolean {
  const method = middlewareMethod(middleware.method);
  return (
    (method === "any" || method === routeMethod.toLowerCase()) &&
    locationCovers(middleware.location, routeLocation)
  );
}

/**
 * Whether the paths of the route `full` begin with the pattern `prefix`. A
 * `::name` takes at least one segment, and what follows it ends the path.
 */
function locationCovers(prefix: string, full: string): boolean {
  const prefixSegs = prefix.split("/").filter(Boolean);
  const fullSegs = full.split("/").filter(Boolean);
  if (prefixSegs.length > fullSegs.length) return false;
  const catchAll = prefixSegs.findIndex((segment) => segment.startsWith("::"));
  const head = catchAll < 0 ? prefixSegs : prefixSegs.slice(0, catchAll);
  const tail = catchAll < 0 ? [] : prefixSegs.slice(catchAll + 1);
  return (
    head.every((segment, index) => segmentMatches(segment, fullSegs[index])) &&
    tail.every(
      (segment, index) =>
        segment === fullSegs[fullSegs.length - tail.length + index],
    )
  );
}

function toMiddlewareInfo(
  id: string,
  handler: RouteHandler,
  mode: MiddlewareMode,
): MiddlewareInfo {
  const callbackName = handler.callback.name || "anonymous";
  return {
    id,
    mode,
    location: handler.location,
    method: handler.method,
    callbackName,
    priority: handler.priority,
    isAuth: isAuthMiddleware({ callbackName }),
  };
}

function listMiddlewareEntries() {
  return getRegisteredRouteHandlers().flatMap(({ id, handler }) => {
    const { mode } = handler;
    return isMiddlewareMode(mode) ? [{ id, handler, mode }] : [];
  });
}

function applicableMiddleware(
  routeLocation: string,
  routeMethod: string,
): MiddlewareInfo[] {
  return listMiddlewareEntries()
    .filter(({ handler }) =>
      middlewareMatches(handler, routeLocation, routeMethod),
    )
    .sort(comparePriorityThenMode)
    .map(({ id, handler, mode }) => toMiddlewareInfo(id, handler, mode));
}

function comparePriorityThenMode(
  a: { handler: RouteHandler },
  b: { handler: RouteHandler },
): number {
  const modeOrder = {
    prefix: 0,
    postfix: 1,
    monitor: 2,
    handler: 3,
    websocket: 4,
  } satisfies Record<RouteHandlerMode, number>;
  const am = modeOrder[a.handler.mode] ?? 99;
  const bm = modeOrder[b.handler.mode] ?? 99;
  if (am !== bm) return am - bm;
  const ap = a.handler.priority ?? 2;
  const bp = b.handler.priority ?? 2;
  return ap - bp;
}

function controllerNameOf(handler: RouteHandler): string | null {
  return handler.controller.name || null;
}

/**
 * The handler as written. The callback the runtime hands out can be a proxy
 * whose source is unreadable; the controller prototype, passed as is, still
 * holds the method itself.
 */
export function handlerMethod(
  handler: Pick<RouteHandler, "callback" | "controller">,
): Function {
  const name = handler.callback.name;
  const prototype: unknown = handler.controller.prototype;
  const method: unknown =
    name && isRecord(prototype) ? prototype[name] : undefined;
  return isFunction(method) ? method : handler.callback;
}

/** The DMS decorator that reads the session of a request without requiring one. */
const OPTIONAL_AUTH_DECORATOR = "IfAuthUser";

/**
 * The guards on the class of a controller, by name. A guard the class inherits
 * is only known by its provider, which the class holds under a symbol, and is
 * named `Auth`.
 */
function classGuardsOf(
  properties: Record<PropertyKey, ComputedParameter>,
  decorators: ControllerDecorators | undefined,
): string[] {
  const names = decorators?.classDecorators ?? [];
  const guards = names.filter(isAuthDecorator);
  if (guards.length > 0 || names.includes(OPTIONAL_AUTH_DECORATOR)) {
    return guards;
  }
  const inherited = Object.getOwnPropertySymbols(properties).some(
    (key) =>
      Object.hasOwn(properties, key) &&
      probeProperty(properties[key]).decorator === "Auth",
  );
  return inherited ? ["Auth"] : [];
}

function authGuardsOf(
  parameters: ParameterInfo[],
  properties: PropertyInfo[],
  middleware: MiddlewareInfo[],
  classGuards: string[],
): string[] {
  return [
    ...new Set([
      ...middleware
        .filter((entry) => entry.isAuth && entry.mode === "prefix")
        .map((entry) => entry.callbackName),
      ...classGuards,
      ...properties
        .map((property) => property.decorator)
        .filter(
          (decorator) => decorator === "Auth" || isAuthDecorator(decorator),
        ),
      ...parameters
        .filter((parameter) => parameter.source === "auth")
        .map((parameter) => parameter.decorator ?? "authentication"),
    ]),
  ];
}

function inspectHandler(id: string, handler: RouteHandler): RouteInspection {
  const isHandler = handler.mode === "handler";
  const callbackName = handler.callback.name || "anonymous";
  const decorators = isHandler ? controllerDecorators(handler) : undefined;
  const decorated = ownEntry(decorators?.methods, callbackName) ?? [];
  const parameters = handler.parameters.map((param, index) =>
    inspectParameter(
      param,
      index,
      decorated.filter((entry) => entry.index === index),
    ),
  );
  const properties = inspectProperties(handler.properties, decorators);
  const middleware = isHandler
    ? applicableMiddleware(handler.location, handler.method)
    : [];
  return {
    id,
    location: handler.location,
    method: handler.method,
    mode: handler.mode,
    callbackName,
    controllerName: controllerNameOf(handler),
    module: handler.module ?? null,
    priority: handler.priority,
    parameters,
    properties,
    applicableMiddleware: middleware,
    errorCodes: isHandler ? probeHandlerErrors(handlerMethod(handler)) : [],
    authGuards: authGuardsOf(
      parameters,
      properties,
      middleware,
      classGuardsOf(handler.properties, decorators),
    ),
  };
}

/**
 * What the Routes page knows of the route `id` beyond `getRegisteredRoutes()`:
 * its parameter names and sources (Body/Query/Param/Header), the middleware
 * scoped to its path and its controller layout, read from runtime internals
 * the AntelopeJS runtime does not expose yet. `undefined` when no registered
 * route has that id.
 */
export function getRouteInspection(id: string): RouteInspection | undefined {
  const registered = getRegisteredRouteHandlers().find(
    (route) => route.id === id,
  );
  if (!registered) return undefined;
  return inspectHandler(registered.id, registered.handler);
}
