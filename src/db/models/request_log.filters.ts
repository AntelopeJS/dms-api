import type {
  EventCondition,
  EventMatch,
  EventPath,
} from "@antelopejs/interface-event-store";
import {
  ID_PREFIX_END,
  pathEncoded,
  requestIdPrefix,
} from "./request_log.search";
import {
  type RequestLogStatusClass,
  STATUS_CLASS_RANGES,
} from "./request_log.status";
import type { RequestLog } from "../tables/request_log.table";
import { normalizeRoutePath } from "../tables/routes_statistics.table";

export interface RequestLogFilters {
  routeId?: string;
  /**
   * The route's path. Stored paths are canonical: a handler location with its
   * trailing slash names the same route.
   */
  uri?: string;
  /** The path exactly as requested: one resource of a route. */
  rawPath?: string;
  method?: string;
  /** Any of these request methods. */
  methods?: string[];
  /**
   * Method of the route the request reached (`routeMethod ?? method`): a
   * route filter, which keeps a HEAD served by the GET handler on its GET
   * route.
   */
  routeMethod?: string;
  /** Substring of the error message, case-insensitive. */
  errorMessage?: string;
  statusClass?: RequestLogStatusClass;
  statusMin?: number;
  statusMax?: number;
  slowThresholdMs?: number;
  search?: string;
  /** The request's own `x-request-id`. */
  requestId?: string;
  since?: Date;
  /**
   * Strictly before this instant: windows are half-open, `[since, until)`,
   * so two adjacent windows never count the same request twice.
   */
  until?: Date;
  /**
   * API traffic only: leaves out the requests a source marked (the Tester's),
   * as the statistics and the health do. The request table keeps them.
   */
  apiTrafficOnly?: boolean;
  /** The requests no route answered only, or those a route answered only. */
  isStray?: boolean;
  /** The requests of one user's Tester only: their `sourceUser`. */
  testerOf?: string;
  cursor?: string;
  limit?: number;
  /**
   * Route scope: `METHOD:uri` keys the result is restricted to (see
   * `getScopedRouteKeys`). Absent means no scope filtering; an empty list
   * matches nothing, which is what an empty scope should return.
   */
  routeKeys?: string[];
}

/** `source` of a request the console's Tester sent. */
const TESTER_SOURCE = "tester";

type LogMatch = EventMatch<RequestLog>;
type LogCondition = EventCondition<EventPath<RequestLog>>;

function reachesMethod(method: string): LogCondition {
  return {
    any: [
      { field: "routeMethod", op: "eq", value: method },
      {
        all: [
          { field: "routeMethod", op: "eq", value: null },
          { field: "method", op: "eq", value: method },
        ],
      },
    ],
  };
}

/**
 * The route is one of the `METHOD:uri` keys. A condition of the read, not a
 * filter after it: pages then count scoped rows, and one can never come back
 * short, or empty with a cursor, because other traffic crowded it out.
 */
function reachesRoute(routeKeys: readonly string[]): LogCondition {
  const uris = new Map<string, string[]>();
  for (const key of routeKeys) {
    const separator = key.indexOf(":");
    const method = key.slice(0, separator);
    const known = uris.get(method) ?? [];
    known.push(key.slice(separator + 1));
    uris.set(method, known);
  }
  return {
    any: [...uris].map(([method, value]) => ({
      all: [reachesMethod(method), { field: "uri", op: "in", value }],
    })),
  };
}

/**
 * A request id, or its first digits, is looked up as a range of ids. Any
 * other search reads the path, as typed or as stored percent-encoded, and the
 * error message of every request of the period.
 */
function* searchConditions(search: string): Generator<LogCondition> {
  const prefix = requestIdPrefix(search);
  if (prefix) {
    yield { field: "_id", op: "gte", value: prefix };
    yield { field: "_id", op: "lt", value: `${prefix}${ID_PREFIX_END}` };
    return;
  }
  yield {
    any: [...new Set([search, pathEncoded(search)])].flatMap(
      (value): LogCondition[] => [
        { field: "rawPath", op: "contains", value },
        { field: "error.message", op: "contains", value },
      ],
    ),
  };
}

function* statusConditions(
  filters: RequestLogFilters,
): Generator<LogCondition> {
  const { statusClass, statusMin, statusMax, slowThresholdMs } = filters;
  if (statusClass) {
    const { min, max } = STATUS_CLASS_RANGES[statusClass];
    yield { field: "statusCode", op: "gte", value: min };
    if (max !== undefined) yield { field: "statusCode", op: "lt", value: max };
  }
  if (statusMin !== undefined) {
    yield { field: "statusCode", op: "gte", value: statusMin };
  }
  if (statusMax !== undefined) {
    yield { field: "statusCode", op: "lte", value: statusMax };
  }
  if (slowThresholdMs !== undefined) {
    yield { field: "responseTimeMs", op: "gte", value: slowThresholdMs };
  }
}

function* conditionsOf(filters: RequestLogFilters): Generator<LogCondition> {
  const { routeId, uri, method, methods, routeMethod, rawPath } = filters;
  if (filters.apiTrafficOnly) yield { field: "source", op: "eq", value: null };
  if (filters.testerOf !== undefined) {
    yield { field: "source", op: "eq", value: TESTER_SOURCE };
    yield { field: "sourceUser", op: "eq", value: filters.testerOf };
  }
  if (routeId) yield { field: "routeId", op: "eq", value: routeId };
  if (filters.isStray !== undefined) {
    const op = filters.isStray ? "eq" : "ne";
    yield { field: "routeId", op, value: null };
  }
  if (uri) yield { field: "uri", op: "eq", value: normalizeRoutePath(uri) };
  if (method) yield { field: "method", op: "eq", value: method.toUpperCase() };
  if (methods) {
    const value = methods.map((each) => each.toUpperCase());
    yield { field: "method", op: "in", value };
  }
  if (routeMethod) yield reachesMethod(routeMethod.toUpperCase());
  if (rawPath) yield { field: "rawPath", op: "eq", value: rawPath };
  if (filters.requestId) {
    yield { field: "requestId", op: "eq", value: filters.requestId };
  }
  if (filters.errorMessage) {
    const value = filters.errorMessage;
    yield { field: "error.message", op: "contains", value };
  }
  if (filters.routeKeys) yield reachesRoute(filters.routeKeys);
  if (filters.search) yield* searchConditions(filters.search);
  yield* statusConditions(filters);
}

/** What the event store reads for `filters`: their period and conditions. */
export function matchOf(filters: RequestLogFilters): LogMatch {
  return {
    from: filters.since,
    to: filters.until,
    filter: [...conditionsOf(filters)],
  };
}
