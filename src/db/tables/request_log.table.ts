import { createHash } from "node:crypto";
import {
  EventField,
  Filterable,
  ProjectEvent,
  RegisterEventRollup,
  RegisterEventStream,
  TimeField,
} from "@antelopejs/interface-event-store";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { getBaseConfig } from "../../config";
import {
  MS_PER_DAY,
  SCHEMA_NAME,
  UNMATCHED_URI_MAX_LENGTH,
} from "../../types/constants";
import { ApiSettingsModel } from "../models/api_settings.model";
import { normalizeRoutePath } from "./routes_statistics.table";

export type RequestLogError = {
  message: string;
  stack?: string;
};

/**
 * Why a body was not stored, so the console can say it instead of an empty
 * "no body":
 *  - `disabled`: body capture is off (maximum body size 0);
 *  - `too-large`: the request body went over the server's limit and was
 *    refused (413) before anything read it;
 *  - `not-json`: a type the capture cannot redact by key (text, XML, binary,
 *    multipart, a JSON scalar);
 *  - `malformed`: announced as JSON or a form, but did not parse;
 *  - `empty`: there was no body;
 *  - `not-read`: a body was sent, but the request was answered before any
 *    handler read it (unknown route, rejected by a guard);
 *  - `streamed`: the response was written as a stream, which is not read;
 *  - `pseudonymised`: it mentioned a member who was deleted, and was erased.
 */
export type RequestLogBodyOmission =
  | "disabled"
  | "too-large"
  | "not-json"
  | "malformed"
  | "empty"
  | "not-read"
  | "streamed"
  | "pseudonymised";

/**
 * Who sent a request, when it is not the API's own traffic: `tester` for a
 * request sent from the console's Tester, `automation` for one an automation
 * procedure sent with `api.call-route`. Such requests stay in the logs but
 * are kept out of the statistics, the health and Needs attention.
 */
export type RequestLogSource = "tester" | "automation";

/**
 * How a request names the user whose Tester sent it: a digest of their id, so
 * neither the token of a call nor its log holds the id itself.
 */
export function sourceUserOf(userId: string): string {
  return createHash("sha256").update(userId).digest("base64url");
}

/** What the capture redacted from a request, section by section. */
export type RequestLogRedactions = {
  /** Query parameter values replaced by `[REDACTED]`. */
  query: number;
  /** Values replaced by `[REDACTED]` in the stored request body. */
  requestBody: number;
  /** Values replaced by `[REDACTED]` in the stored response body. */
  responseBody: number;
  /** Allow-listed headers left out because they carry a secret. */
  headers: string[];
};

/** The `uri` of a request no route matched: the start of its raw path. */
export function unmatchedUri(rawPath: string): string {
  return normalizeRoutePath(rawPath.slice(0, UNMATCHED_URI_MAX_LENGTH));
}

/**
 * A retention in days: the saved setting, else the module's configuration.
 * Read from the database each time, since the instance that applies the
 * retention may not be the one the setting was saved on.
 */
async function savedDays(
  setting: "requestLogRetention" | "statisticsLifetime",
): Promise<number> {
  const saved = await GetModel(ApiSettingsModel).getSingleton();
  return (saved?.[setting] ?? getBaseConfig()[setting]) / MS_PER_DAY;
}

/**
 * The requests the API answered, one event each. The stream has the name, the
 * schema, the fields and the types of the table the module kept them in before
 * the event store, so a store built on the database reads that table's rows.
 */
@RegisterEventStream("request_log", {
  retention: async () => ({ days: await savedDays("requestLogRetention") }),
  storedIn: { schema: SCHEMA_NAME },
})
export class RequestLog extends ProjectEvent {
  /** When the request was answered: it started `responseTimeMs` earlier. */
  @TimeField()
  declare timestamp: Date;

  @Filterable()
  @EventField("string")
  declare method: string;

  /** Registered pattern of the matched handler (e.g. /api/users/:id);
   * {@link unmatchedUri} when no route matched (404 etc.). */
  @Filterable()
  @EventField("string")
  declare uri: string;

  /** Raw URL path as received. */
  @Filterable({ index: false })
  @EventField("string")
  declare rawPath: string;

  /** Route id from getRegisteredRoutes; null when no route matched (404 etc.). */
  @Filterable()
  @EventField("string")
  declare routeId?: string;

  /**
   * Method of the route that served the request, when it differs from the
   * request's: `GET` for a HEAD answered by the GET handler, `ANY` for a
   * handler registered on every method. The route of a log is
   * `routeMethod ?? method` with `uri`.
   */
  @Filterable({ index: false })
  @EventField("string")
  declare routeMethod?: string;

  /** Who sent the request when it is not API traffic (see RequestLogSource). */
  @Filterable({ index: false })
  @EventField("string")
  declare source?: RequestLogSource;

  /** {@link sourceUserOf} the user whose Tester sent the request. */
  @Filterable({ index: false })
  @EventField("string")
  declare sourceUser?: string;

  /** The request's `x-request-id` header, to find a request its sender knows. */
  @Filterable()
  @EventField("string")
  declare requestId?: string;

  /**
   * The route the statistics count the request on, as `getRouteStatsKey`
   * writes it. Absent when they leave it out: no route matched, its duration
   * was not measured, or it has a `source`. Absent too on a request logged by a
   * version that counted it in the `routes_statistics` table.
   */
  @EventField("string")
  declare countedRoute?: string;

  /** The local midnight that starts the day of `timestamp`, with `countedRoute`. */
  @EventField("date")
  declare countedDay?: Date;

  @EventField("json")
  declare pathParams: Record<string, string>;

  @EventField("json")
  declare query: Record<string, string | string[]>;

  @EventField("json")
  declare requestHeaders: Record<string, string>;

  @EventField("string")
  declare requestBody?: string;

  @EventField("boolean")
  declare requestBodyTruncated: boolean;

  /** Why the request body was not stored; absent when it was. */
  @EventField("string")
  declare requestBodyOmitted?: RequestLogBodyOmission;

  /** Bytes of the whole request body, when only its start is stored. */
  @EventField("number")
  declare requestBodySize?: number;

  @Filterable()
  @EventField("number")
  declare statusCode: number;

  /**
   * Time from the request entering the capture middleware to its response.
   * Null when it could not be measured: the request never reached a route
   * (unknown path), so no middleware stamped its start.
   */
  @Filterable()
  @EventField("number")
  declare responseTimeMs?: number | null;

  @EventField("json")
  declare responseHeaders: Record<string, string>;

  @EventField("string")
  declare responseBody?: string;

  @EventField("boolean")
  declare responseBodyTruncated: boolean;

  /** Why the response body was not stored; absent when it was. */
  @EventField("string")
  declare responseBodyOmitted?: RequestLogBodyOmission;

  /** Bytes of the whole response body, when only its start is stored. */
  @EventField("number")
  declare responseBodySize?: number;

  /** What the capture redacted. */
  @EventField("json")
  declare redactions: RequestLogRedactions;

  @Filterable({ index: false })
  @EventField("json")
  declare error?: RequestLogError;

  @EventField("string")
  declare ip?: string;

  @EventField("string")
  declare userAgent?: string;
}

/** Counts the requests that took at least `from` and less than `under` ms. */
function took(from: number, under: number) {
  return {
    count: [
      { field: "responseTimeMs", op: "gte", value: from },
      { field: "responseTimeMs", op: "lt", value: under },
    ],
  } as const;
}

/**
 * How many days a statistics day may be stored before its own start. Its local
 * midnight is up to a day from the midnight UTC its row is stored under, and a
 * restored day is stored one day earlier still.
 */
const STORED_AHEAD_DAYS = 3;

/**
 * The statistics of each route per local day, which outlive the requests. The
 * event store refuses a changed or removed figure: declare another rollup
 * instead.
 */
export const RouteDays = RegisterEventRollup(RequestLog, "route_days", {
  every: "day",
  groupBy: { route: "countedRoute", day: "countedDay" },
  figures: {
    calls: "count",
    clientErrors: {
      count: [
        { field: "statusCode", op: "gte", value: 400 },
        { field: "statusCode", op: "lt", value: 500 },
      ],
    },
    serverErrors: { count: [{ field: "statusCode", op: "gte", value: 500 }] },
    timed: { count: [{ field: "responseTimeMs", op: "ne", value: null }] },
    totalMs: { sum: "responseTimeMs" },
    minMs: { min: "responseTimeMs" },
    maxMs: { max: "responseTimeMs" },
    under5: took(0, 5),
    under10: took(5, 10),
    under25: took(10, 25),
    under50: took(25, 50),
    under75: took(50, 75),
    under100: took(75, 100),
    under150: took(100, 150),
    under200: took(150, 200),
    under300: took(200, 300),
    under500: took(300, 500),
    under750: took(500, 750),
    under1000: took(750, 1000),
    under1500: took(1000, 1500),
    under2000: took(1500, 2000),
    under3000: took(2000, 3000),
    under5000: took(3000, 5000),
    under10000: took(5000, 10000),
    slowest: { count: [{ field: "responseTimeMs", op: "gte", value: 10000 }] },
  },
  retention: async () => ({
    days: (await savedDays("statisticsLifetime")) + STORED_AHEAD_DAYS,
  }),
});
