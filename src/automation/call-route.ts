import type {
  ActionType,
  ExecutionCtx,
  JsonValue,
} from "@antelopejs/interface-dms-automation";
import { apiOrigin } from "@/services/api-origin";
import {
  callRequestId,
  type OriginReader,
  prepareRouteCall,
  ROUTE_CALL_LIMITS,
  type RouteCallInput,
  sendRouteCall,
} from "@/services/route-call";
import { fieldHint, fieldTitle, nodeText, titledProperties } from "./i18n";
import { nullable, objectSchema, routeRefInput } from "./outputs";
import { refreshSettings } from "./scope";

const NODE = "callRoute";

type CallRouteInput = RouteCallInput & { body?: JsonValue };

type CallRouteOutput = {
  ok: boolean;
  statusCode: number | null;
  durationMs: number;
  error: string | null;
  contentType: string | null;
  body: JsonValue;
  bodyTruncated: boolean;
  requestId: string;
  logsPath: string;
  dryRun: boolean;
};

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null) return true;
  if (["string", "number", "boolean"].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).every(isJsonValue);
}

/** What the action reads and calls through. */
export interface CallRouteSources {
  refresh: () => Promise<void>;
  origin: OriginReader;
  send: typeof fetch;
}

const SOURCES: CallRouteSources = {
  refresh: refreshSettings,
  origin: apiOrigin,
  send: (url, init) => fetch(url, init),
};

/** The action, reading the settings and the origin and calling through `sources`. */
export function callRouteActionOf(
  sources: CallRouteSources = SOURCES,
): ActionType<CallRouteInput, CallRouteOutput> {
  const prepare = async (input: CallRouteInput, ctx: ExecutionCtx) => {
    await sources.refresh();
    return prepareRouteCall(
      input,
      callRequestId(ctx.runId, ctx.nodeId),
      sources.origin,
    );
  };
  return {
    id: "api.call-route",
    name: nodeText(NODE, "name"),
    description: nodeText(NODE, "description"),
    icon: "i-ph-paper-plane-tilt",
    inputSchema: {
      type: "object",
      properties: titledProperties({
        route: routeRefInput(fieldHint(NODE, "route")),
        pathParams: {
          type: "object",
          description: fieldHint(NODE, "pathParams"),
          additionalProperties: { type: "string", maxLength: 512 },
          maxProperties: 20,
          default: {},
        },
        query: {
          type: "object",
          additionalProperties: {
            anyOf: [
              { type: "string", maxLength: 2048 },
              { type: "array", items: { type: "string", maxLength: 2048 } },
            ],
          },
          maxProperties: 50,
          default: {},
        },
        body: {
          title: fieldTitle(NODE, "body"),
          description: fieldHint(NODE, "body"),
        },
        credential: {
          type: ["string", "null"],
          description: fieldHint(NODE, "credential"),
          maxLength: 100,
        },
        timeoutMs: {
          type: "integer",
          default: ROUTE_CALL_LIMITS.defaultTimeoutMs,
          minimum: 100,
          maximum: ROUTE_CALL_LIMITS.maxTimeoutMs,
        },
        includeBody: {
          type: "boolean",
          default: false,
          description: fieldHint(NODE, "includeBody"),
        },
      }),
      required: ["route"],
      additionalProperties: false,
    },
    outputSchema: objectSchema({
      ok: { type: "boolean", description: fieldHint(NODE, "ok") },
      statusCode: nullable("integer", {
        description: fieldHint(NODE, "statusCode"),
      }),
      durationMs: { type: "number" },
      error: nullable("string", {
        description: fieldHint(NODE, "error"),
      }),
      contentType: nullable("string"),
      body: {
        description: fieldHint(NODE, "responseBody"),
      },
      bodyTruncated: { type: "boolean" },
      requestId: { type: "string", description: fieldHint(NODE, "requestId") },
      logsPath: { type: "string", description: fieldHint(NODE, "logsPath") },
      dryRun: { type: "boolean" },
    }),
    async dryRun(input, ctx) {
      const call = await prepare(input, ctx);
      return {
        ok: true,
        statusCode: 200,
        durationMs: 0,
        error: null,
        contentType: null,
        body: null,
        bodyTruncated: false,
        requestId: call.requestId,
        logsPath: call.logsPath,
        dryRun: true,
      };
    },
    async execute(input, ctx) {
      const call = await prepare(input, ctx);
      const result = await sendRouteCall(
        call,
        input.includeBody ?? false,
        sources.send,
      );
      return {
        ...result,
        body: isJsonValue(result.body) ? result.body : null,
        requestId: call.requestId,
        logsPath: call.logsPath,
        dryRun: false,
      };
    },
  };
}

export const callRouteAction = callRouteActionOf();
