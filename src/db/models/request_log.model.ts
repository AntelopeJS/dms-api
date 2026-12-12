import { ValueProxy } from "@antelopejs/interface-database";
import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  MS_PER_MINUTE,
  REQUEST_LOG_LIST_MAX_ROWS,
} from "../../types/constants";
import {
  escapeRegex,
  ID_PREFIX_END,
  requestIdPrefix,
  searchPattern,
} from "./request_log.search";

import {
  type RequestLogStatusClass,
  STATUS_CLASS_RANGES,
} from "./request_log.status";

export {
  pathEncoded,
  requestIdPrefix,
  searchPattern,
} from "./request_log.search";
export { type RequestLogStatusClass } from "./request_log.status";
import {
  RequestLog,
  REQUEST_LOG_ORDER_INDEX,
  requestLogTableName,
} from "../tables/request_log.table";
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
  /** The Tester's requests only. */
  testerOnly?: boolean;
  cursor?: string;
  limit?: number;
  /**
   * Route scope: `METHOD:uri` keys the result is restricted to (see
   * `getScopedRouteKeys`). Absent means no scope filtering; an empty list
   * matches nothing, which is what an empty scope should return.
   */
  routeKeys?: string[];
}

export interface RequestLogPage {
  results: RequestLog[];
  nextCursor: string | null;
}

/**
 * The fields a request table row is built from, read without the bodies,
 * and of the error its message alone: a stack weighs kilobytes, times the
 * thousands of rows a table holds after a few "Load more".
 */
export type RequestLogListItem = Pick<
  RequestLog,
  | "_id"
  | "timestamp"
  | "method"
  | "uri"
  | "rawPath"
  | "statusCode"
  | "responseTimeMs"
  | "ip"
  | "routeMethod"
  | "source"
  | "requestId"
> & { errorMessage?: string | null };

/**
 * A request as the automation nodes hand it on: who called which route, how
 * it was answered and how fast, the error message alone. Read without the
 * headers, the bodies, the query, the client and the stack.
 */
export type RequestLogSummaryRow = Pick<
  RequestLog,
  | "_id"
  | "timestamp"
  | "method"
  | "uri"
  | "statusCode"
  | "responseTimeMs"
  | "routeId"
  | "routeMethod"
  | "source"
  | "requestId"
  | "responseBodySize"
> & { errorMessage?: string | null };

/** One page of summaries, newest first. */
export interface RequestLogSummaryPage {
  results: RequestLogSummaryRow[];
  nextCursor: string | null;
}

/** One page of a filtered listing, with the number of matching rows. */
export interface RequestLogListPage {
  results: RequestLogListItem[];
  total: number;
}

/** Columns a listing can be sorted on, each backed by an index. */
export type RequestLogSortKey = "timestamp" | "statusCode" | "responseTimeMs";

export interface RequestLogListOptions {
  offset?: number;
  limit?: number;
  sortKey?: RequestLogSortKey;
  sortDirection?: "asc" | "desc";
}

/**
 * The few fields the aggregations read, projected so a window of traffic can
 * be scanned in one query without carrying headers and bodies along.
 */
export interface RequestLogSample {
  timestamp: Date;
  /** Method of the route the request reached (`routeMethod ?? method`). */
  method: string;
  uri: string;
  statusCode: number;
  /** Null when the duration was not measured (see `RequestLog`). */
  responseTimeMs: number | null;
  errorMessage?: string;
}

/** The calls of one route in one minute answered with one status code. */
export interface RequestLogStatusCount {
  /** Method of the route the request reached (`routeMethod ?? method`). */
  method: string;
  uri: string;
  /** Start of the minute, in milliseconds since the UNIX epoch. */
  minute: number;
  statusCode: number;
  requests: number;
}

const SECONDS_PER_MINUTE = MS_PER_MINUTE / 1000;

const DEFAULT_LIMIT = 50;
/** `source` of a request the console's Tester sent. */
const TESTER_SOURCE = "tester";
const CURSOR_SEPARATOR = "|";
const PSEUDONYMISED_PATH = "[pseudonymised]";

const anyOf = (any: ValueProxy<boolean>, next: ValueProxy<boolean>) =>
  any.or(next);

interface LogCursor {
  timestamp: Date;
  id: string;
}

/** A cursor {@link logCursor} wrote, or undefined. */
function decodeCursor(raw?: string): LogCursor | undefined {
  if (!raw) return undefined;
  const separator = raw.indexOf(CURSOR_SEPARATOR);
  if (separator < 0) return undefined;
  const timestamp = new Date(raw.slice(0, separator));
  const id = raw.slice(separator + 1);
  if (Number.isNaN(+timestamp) || id === "") return undefined;
  return { timestamp, id };
}

/** Largest page {@link RequestLogModel.query} will return, scoped or not. */
export const REQUEST_LOG_MAX_LIMIT = 200;

/** The cursor of a log: listings resume past it, newest first. */
function logCursor(log: Pick<RequestLog, "_id" | "timestamp">): string {
  return `${log.timestamp.toISOString()}${CURSOR_SEPARATOR}${log._id}`;
}

function paginate<Row extends Pick<RequestLog, "_id" | "timestamp">>(
  results: Row[],
  limit: number,
) {
  if (results.length > limit) {
    const trimmed = results.slice(0, limit);
    return {
      results: trimmed,
      nextCursor: logCursor(trimmed[trimmed.length - 1]),
    };
  }
  return { results, nextCursor: null };
}

export class RequestLogModel extends BasicDataModel(
  RequestLog,
  requestLogTableName,
) {
  async query(filters: RequestLogFilters): Promise<RequestLogPage> {
    const limit = Math.min(
      filters.limit ?? DEFAULT_LIMIT,
      REQUEST_LOG_MAX_LIMIT,
    );
    const q = this.applyFilters(
      this.table.orderBy(REQUEST_LOG_ORDER_INDEX, "desc"),
      filters,
    );
    const results = await q.slice(0, limit + 1).run();
    return paginate(results, limit);
  }

  /**
   * The page {@link query} returns, as summaries: the projection runs in the
   * database, so headers and bodies never leave it.
   */
  async querySummary(
    filters: RequestLogFilters,
  ): Promise<RequestLogSummaryPage> {
    const limit = Math.min(
      filters.limit ?? DEFAULT_LIMIT,
      REQUEST_LOG_MAX_LIMIT,
    );
    const ordered = this.applyFilters(
      this.table.orderBy(REQUEST_LOG_ORDER_INDEX, "desc"),
      filters,
    );
    const results = await this.summaryItems(ordered.slice(0, limit + 1));
    return paginate(results, limit);
  }

  /** One request by its id, as a summary. */
  async summaryById(id: string): Promise<RequestLogSummaryRow | undefined> {
    const [row] = await this.summaryItems(
      this.table.filter((doc) => doc.key("_id").eq(id)).slice(0, 1),
    );
    return row;
  }

  /**
   * One page of the rows matching `filters`, by offset, with their total:
   * what a table view over the logs pages through, and counts its tabs with. The DMS table loads more rows by asking for a larger page from
   * the first row, so the page goes up to `REQUEST_LOG_LIST_MAX_ROWS`. A
   * limit of 0 asks for the total alone: a slice of 0 rows would read as "no
   * limit" to the database.
   */
  async list(
    filters: RequestLogFilters,
    options: RequestLogListOptions,
  ): Promise<RequestLogListPage> {
    const limit = Math.min(
      options.limit ?? DEFAULT_LIMIT,
      REQUEST_LOG_LIST_MAX_ROWS,
    );
    const offset = Math.max(0, options.offset ?? 0);
    const sortKey = options.sortKey ?? "timestamp";
    const index = sortKey === "timestamp" ? REQUEST_LOG_ORDER_INDEX : sortKey;
    const ordered = this.applyFilters(
      this.table.orderBy(index, options.sortDirection ?? "desc"),
      filters,
    );
    const [results, total] = await Promise.all([
      limit > 0 ? this.listItems(ordered.slice(offset, offset + limit)) : [],
      this.applyFilters(this.table, filters).count().run(),
    ]);
    return { results, total };
  }

  /**
   * Every row matching `filters`, reduced to the fields aggregations read. The
   * Tester's requests are left out: they are logged, not counted (see
   * RequestLogSource).
   */
  async samples(filters: RequestLogFilters): Promise<RequestLogSample[]> {
    return this.applyFilters(this.table, { ...filters, apiTrafficOnly: true })
      .map((doc) => ({
        timestamp: doc.key("timestamp"),
        method: doc.key("routeMethod").default(doc.key("method")),
        uri: doc.key("uri"),
        statusCode: doc.key("statusCode"),
        responseTimeMs: doc.key("responseTimeMs"),
        errorMessage: doc.key("error").default(null).key("message"),
      }))
      .run();
  }

  /**
   * The rows matching `filters`, counted by the database per route, minute
   * and status code: what a count over days reads instead of every row. The
   * Tester's requests are left out, as in `samples`.
   */
  async statusCounts(
    filters: RequestLogFilters,
  ): Promise<RequestLogStatusCount[]> {
    const groups = await this.applyFilters(this.table, {
      ...filters,
      apiTrafficOnly: true,
    })
      .map((doc) => ({
        call: {
          method: doc.key("routeMethod").default(doc.key("method")),
          uri: doc.key("uri"),
          minute: doc.key("timestamp").epoch().div(SECONDS_PER_MINUTE).floor(),
          statusCode: doc.key("statusCode"),
        },
      }))
      .group("call", (calls, call) => ({ call, requests: calls.count() }))
      .run();
    return groups.map(({ call, requests }) => ({
      ...call,
      minute: call.minute * MS_PER_MINUTE,
      requests,
    }));
  }

  private summaryItems(rows: this["table"]): Promise<RequestLogSummaryRow[]> {
    return rows
      .map((doc) => ({
        _id: doc.key("_id"),
        timestamp: doc.key("timestamp"),
        method: doc.key("method"),
        uri: doc.key("uri"),
        statusCode: doc.key("statusCode"),
        responseTimeMs: doc.key("responseTimeMs"),
        errorMessage: doc.key("error").default(null).key("message"),
        routeId: doc.key("routeId"),
        routeMethod: doc.key("routeMethod"),
        source: doc.key("source"),
        requestId: doc.key("requestId"),
        responseBodySize: doc.key("responseBodySize"),
      }))
      .run();
  }

  private listItems(rows: this["table"]): Promise<RequestLogListItem[]> {
    return rows
      .map((doc) => ({
        _id: doc.key("_id"),
        timestamp: doc.key("timestamp"),
        method: doc.key("method"),
        uri: doc.key("uri"),
        rawPath: doc.key("rawPath"),
        statusCode: doc.key("statusCode"),
        responseTimeMs: doc.key("responseTimeMs"),
        errorMessage: doc.key("error").default(null).key("message"),
        ip: doc.key("ip"),
        routeMethod: doc.key("routeMethod"),
        source: doc.key("source"),
        requestId: doc.key("requestId"),
      }))
      .run();
  }

  private applyFilters(
    q: this["table"],
    filters: RequestLogFilters,
  ): this["table"] {
    return this.applyStatusFilters(
      this.applySearch(this.applyScalarFilters(q, filters), filters),
      filters,
    );
  }

  /**
   * `filters` other than the search and the status, as query predicates. The
   * scope rebuilds the `METHOD:uri` key inside the query so the scope is a
   * database predicate, not a post-filter: pagination then counts scoped rows,
   * and a page can never come back short (or empty with a cursor) because
   * unscoped traffic crowded the raw window out. The method is the route's: a
   * HEAD served by the GET handler is in the GET route's scope.
   */
  private applyScalarFilters(
    q: this["table"],
    filters: RequestLogFilters,
  ): this["table"] {
    const cursor = decodeCursor(filters.cursor);
    if (cursor) {
      q = q.filter((doc) =>
        doc
          .key("timestamp")
          .lt(cursor.timestamp)
          .or(
            doc
              .key("timestamp")
              .eq(cursor.timestamp)
              .and(doc.key("_id").lt(cursor.id)),
          ),
      );
    }
    const since = filters.since;
    if (since) {
      q = q.filter((doc) => doc.key("timestamp").ge(since));
    }
    const until = filters.until;
    if (until) {
      q = q.filter((doc) => doc.key("timestamp").lt(until));
    }
    if (filters.apiTrafficOnly) {
      q = q.filter((doc) => doc.key("source").default("").eq(""));
    }
    if (filters.testerOnly) {
      q = q.filter((doc) => doc.key("source").default("").eq(TESTER_SOURCE));
    }
    const routeId = filters.routeId;
    if (routeId) {
      q = q.filter((doc) => doc.key("routeId").eq(routeId));
    }
    if (filters.uri) {
      const uri = normalizeRoutePath(filters.uri);
      q = q.filter((doc) => doc.key("uri").eq(uri));
    }
    if (filters.method) {
      const method = filters.method.toUpperCase();
      q = q.filter((doc) => doc.key("method").eq(method));
    }
    if (filters.methods) {
      const methods = filters.methods.map((method) => method.toUpperCase());
      q = q.filter((doc) =>
        ValueProxy.constant(methods).includes(doc.key("method").cast<string>()),
      );
    }
    if (filters.routeMethod) {
      const method = filters.routeMethod.toUpperCase();
      q = q.filter((doc) =>
        doc.key("routeMethod").default(doc.key("method")).eq(method),
      );
    }
    const rawPath = filters.rawPath;
    if (rawPath) {
      q = q.filter((doc) => doc.key("rawPath").eq(rawPath));
    }
    const requestId = filters.requestId;
    if (requestId) {
      q = q.filter((doc) => doc.key("requestId").eq(requestId));
    }
    if (filters.errorMessage) {
      const pattern = `(?i)${escapeRegex(filters.errorMessage)}`;
      q = q.filter((doc) =>
        doc
          .key("error")
          .default(null)
          .key("message")
          .default("")
          .match(pattern),
      );
    }
    const routeKeys = filters.routeKeys;
    if (routeKeys) {
      q = q.filter((doc) =>
        ValueProxy.constant(routeKeys).includes(
          doc
            .key("routeMethod")
            .default(doc.key("method"))
            .cast<string>()
            .concat(":")
            .concat(doc.key("uri")),
        ),
      );
    }
    return q;
  }

  /**
   * A request id, or its first digits, is looked up on the `_id` index. Any
   * other search scans the rows for the path (as typed or as stored,
   * percent-encoded) and the error message: the database cannot use an
   * index for a substring, so the period filter is what keeps it short.
   */
  private applySearch(
    q: this["table"],
    filters: RequestLogFilters,
  ): this["table"] {
    if (!filters.search) return q;
    const prefix = requestIdPrefix(filters.search);
    if (prefix) {
      return q.filter((doc) =>
        doc
          .key("_id")
          .ge(prefix)
          .and(doc.key("_id").lt(`${prefix}${ID_PREFIX_END}`)),
      );
    }
    const pattern = searchPattern(filters.search);
    return q.filter((doc) =>
      doc
        .key("rawPath")
        .match(pattern)
        .or(
          doc
            .key("error")
            .default(null)
            .key("message")
            .default("")
            .match(pattern),
        ),
    );
  }

  private applyStatusFilters(
    q: this["table"],
    filters: RequestLogFilters,
  ): this["table"] {
    if (filters.statusClass) {
      const { min, max } = STATUS_CLASS_RANGES[filters.statusClass];
      q = q.filter((doc) => {
        const lower = doc.key("statusCode").ge(min);
        return max === undefined
          ? lower
          : lower.and(doc.key("statusCode").lt(max));
      });
    }
    const statusMin = filters.statusMin;
    if (statusMin !== undefined) {
      q = q.filter((doc) => doc.key("statusCode").ge(statusMin));
    }
    const statusMax = filters.statusMax;
    if (statusMax !== undefined) {
      q = q.filter((doc) => doc.key("statusCode").le(statusMax));
    }
    const slowThresholdMs = filters.slowThresholdMs;
    if (slowThresholdMs !== undefined) {
      q = q.filter((doc) => doc.key("responseTimeMs").ge(slowThresholdMs));
    }
    return q;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    return this.table
      .filter((doc) => doc.key("timestamp").lt(cutoff))
      .delete()
      .run();
  }

  /**
   * Keeps the rows that mention a deleted member (`userId` or `email` in the
   * path, the request id, the agent, a header or query key or value, a body
   * or the error) and replaces what identifies them: the client address and
   * agent, the request id, the headers, the query, the path parameters, the
   * raw path (back to its route; a path no route matched is replaced as is
   * its `uri`) and the bodies and error. A query parameter repeated in the
   * URL is stored as a list, and each of its values is searched. Returns the
   * rows kept.
   */
  async pseudonymiseMember(userId: string, email: string): Promise<number> {
    const patterns = [userId, email]
      .filter((value) => value !== "")
      .map((value) => searchPattern(value));
    if (patterns.length === 0) return 0;
    const names = (text: ValueProxy<string>) =>
      patterns.map((pattern) => text.match(pattern)).reduce(anyOf);
    const namesInList = (list: ValueProxy<string[]>) =>
      list
        .filter((item) => names(item))
        .isempty()
        .not();
    const isList = (value: ValueProxy<string | string[]>) =>
      value.match("^").not();
    const namesInValue = (value: ValueProxy<string | string[]>) =>
      names(value.cast()).or(isList(value).and(namesInList(value.cast())));
    const namesInMap = (map: ValueProxy<Record<string, string | string[]>>) =>
      namesInList(map.keys<Record<string, string>>().cast<string[]>()).or(
        map.values().filter(namesInValue).isempty().not(),
      );
    const mentions = (doc: ValueProxy<RequestLog>) =>
      [
        names(doc.key("rawPath")),
        names(doc.key("uri")),
        names(doc.key("requestId").default("")),
        names(doc.key("userAgent").default("")),
        names(doc.key("requestBody").default("")),
        names(doc.key("responseBody").default("")),
        names(doc.key("error").default(null).key("message").default("")),
        namesInMap(doc.key("query").default({})),
        namesInMap(doc.key("requestHeaders").default({})),
        namesInMap(doc.key("responseHeaders").default({})),
      ].reduce(anyOf);
    const pseudonymised = await this.table
      .filter(mentions)
      .update((doc) => ({
        rawPath: doc.key("uri"),
        ip: "",
        userAgent: "",
        requestId: "",
        requestHeaders: {},
        query: {},
        pathParams: {},
        requestBody: "",
        requestBodyOmitted: "pseudonymised" as const,
        responseHeaders: {},
        responseBody: "",
        responseBodyOmitted: "pseudonymised" as const,
        error: { message: "" },
      }))
      .run();
    await this.table
      .filter((doc) => names(doc.key("uri")))
      .update({
        uri: PSEUDONYMISED_PATH,
        rawPath: PSEUDONYMISED_PATH,
      })
      .run();
    return pseudonymised;
  }
}
