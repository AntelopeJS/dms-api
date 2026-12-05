import { GetModel } from "@antelopejs/interface-database-decorators";
import type { ActionType } from "@antelopejs/interface-dms-automation";
import { RequestLogModel, RouteModel } from "@/db";
import { routeLink, testerLink } from "@/services/links";
import {
  type DeclaredParameter,
  getRouteFacts,
  type RouteFacts,
} from "@/services/route-catalog";
import { routeStates } from "@/services/route-state";
import { scopeRouteKey } from "@/services/scope";
import { fieldHint, nodeText, titledProperties } from "./i18n";
import { nullable, objectSchema, routeRefInput, VERDICTS } from "./outputs";
import { activeScopeKeys } from "./scope";

interface GetRouteDetailInput {
  route: string;
}

type GetRouteDetailOutput = {
  found: boolean;
  route: string | null;
  method: string | null;
  path: string | null;
  folder: string | null;
  module: string | null;
  own: boolean | null;
  inScope: boolean | null;
  controller: string | null;
  handler: string | null;
  authStatus: string | null;
  authGuards: string[];
  unauthorized7d: number;
  parameters: DeclaredParameter[];
  state: string | null;
  verdict: string | null;
  requests24h: number;
  p95Ms: number | null;
  firstCallAt: string | null;
  lastCallAt: string | null;
  registeredAt: string | null;
  routePath: string | null;
  testerPath: string | null;
};

const NOT_FOUND: GetRouteDetailOutput = {
  found: false,
  route: null,
  method: null,
  path: null,
  folder: null,
  module: null,
  own: null,
  inScope: null,
  controller: null,
  handler: null,
  authStatus: null,
  authGuards: [],
  unauthorized7d: 0,
  parameters: [],
  state: null,
  verdict: null,
  requests24h: 0,
  p95Ms: null,
  firstCallAt: null,
  lastCallAt: null,
  registeredAt: null,
  routePath: null,
  testerPath: null,
};

/** What the action reads. */
export interface RouteDetailSources {
  scopeKeys: () => Promise<Set<string> | null>;
  facts: (ref: string) => Promise<RouteFacts | undefined>;
  states: typeof routeStates;
}

const SOURCES: RouteDetailSources = {
  scopeKeys: () => activeScopeKeys(),
  facts: (ref) =>
    getRouteFacts(
      { logs: GetModel(RequestLogModel), routes: GetModel(RouteModel) },
      ref,
    ),
  states: routeStates,
};

const NODE = "getRouteDetail";

/** The action, reading through `sources`. */
export function getRouteDetailActionOf(
  sources: RouteDetailSources = SOURCES,
): ActionType<GetRouteDetailInput, GetRouteDetailOutput> {
  return {
    id: "api.get-route-detail",
    name: nodeText(NODE, "name"),
    description: nodeText(NODE, "description"),
    icon: "i-ph-signpost",
    sideEffects: false,
    inputSchema: {
      type: "object",
      properties: titledProperties({
        route: routeRefInput(fieldHint(NODE, "route")),
      }),
      required: ["route"],
      additionalProperties: false,
    },
    outputSchema: objectSchema({
      found: {
        type: "boolean",
        description: fieldHint(NODE, "found"),
      },
      route: nullable("string"),
      method: nullable("string"),
      path: nullable("string"),
      folder: nullable("string"),
      module: nullable("string"),
      own: nullable("boolean"),
      inScope: nullable("boolean", {
        description: fieldHint(NODE, "inScope"),
      }),
      controller: nullable("string"),
      handler: nullable("string"),
      authStatus: nullable("string", {
        enum: ["required", "probable", "unknown", null],
      }),
      authGuards: { type: "array", items: { type: "string" } },
      unauthorized7d: {
        type: "integer",
        description: fieldHint(NODE, "unauthorized7d"),
      },
      parameters: {
        type: "array",
        items: objectSchema({
          name: { type: "string" },
          in: { type: "string", enum: ["path", "query", "header"] },
          type: { type: "string" },
          required: { type: "boolean" },
        }),
      },
      state: nullable("string", {
        enum: [
          "failing",
          "slow",
          "client-errors",
          "recovered",
          "healthy",
          "idle",
          null,
        ],
      }),
      verdict: nullable("string", { enum: [...VERDICTS, null] }),
      requests24h: { type: "integer" },
      p95Ms: nullable("number"),
      firstCallAt: nullable("string", { format: "date-time" }),
      lastCallAt: nullable("string", { format: "date-time" }),
      registeredAt: nullable("string", { format: "date-time" }),
      routePath: nullable("string"),
      testerPath: nullable("string"),
    }),
    async execute(input) {
      const keys = await sources.scopeKeys();
      const facts = await sources.facts(input.route);
      if (!facts) return NOT_FOUND;
      const state = (await sources.states()).of(facts.method, facts.path);
      return {
        found: true,
        route: facts.ref,
        method: facts.method,
        path: facts.path,
        folder: facts.folder,
        module: facts.module,
        own: facts.own,
        inScope: !keys || keys.has(scopeRouteKey(facts.method, facts.path)),
        controller: facts.controller,
        handler: facts.handler,
        authStatus: facts.auth.status,
        authGuards: facts.auth.guards,
        unauthorized7d: facts.auth.unauthorized,
        parameters: facts.parameters,
        state: state.state,
        verdict: state.verdict,
        requests24h: state.requests,
        p95Ms: state.p95Ms,
        firstCallAt: state.firstCallAt,
        lastCallAt: state.lastCallAt,
        registeredAt: facts.registeredAt,
        routePath: routeLink(facts.ref),
        testerPath: testerLink(facts.ref),
      };
    },
  };
}

export const getRouteDetailAction = getRouteDetailActionOf();
