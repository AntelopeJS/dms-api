import {
  type EventCondition,
  type EventMatch,
  type EventPath,
  GetEventStream,
} from "@antelopejs/interface-event-store";
import { isString } from "../../guards";
import { REQUEST_LOG_LIST_MAX_ROWS } from "../../types/constants";
import {
  type DeletedMember,
  logsPerPage,
  mentionsMember,
  pathWithoutMember,
  pseudonymisedFields,
} from "./request_log.erasure";
import {
  ID_PREFIX_END,
  pathEncoded,
  requestIdPrefix,
} from "./request_log.search";
import {
  type RequestLogStatusClass,
  STATUS_CLASS_RANGES,
} from "./request_log.status";
import { RequestLog } from "../tables/request_log.table";
import { normalizeRoutePath } from "../tables/routes_statistics.table";

export { type DeletedMember, withoutMember } from "./request_log.erasure";
export { pathEncoded, requestIdPrefix } from "./request_log.search";
export { type RequestLogStatusClass } from "./request_log.status";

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
  | "ip"
  | "routeMethod"
  | "source"
  | "requestId"
> & { responseTimeMs: number | null; errorMessage?: string | null };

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
  | "routeId"
  | "routeMethod"
  | "source"
  | "requestId"
  | "responseBodySize"
> & { responseTimeMs: number | null; errorMessage?: string | null };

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

/** How many requests were answered with one status code. */
export type StatusTotal = Pick<
  RequestLogStatusCount,
  "statusCode" | "requests"
>;

/** One error message and how often it was answered. */
export interface RequestLogErrorGroup {
  status: number;
  message: string | null;
  count: number;
  first: Date;
  last: Date;
}

const DEFAULT_LIMIT = 50;
/** `source` of a request the console's Tester sent. */
const TESTER_SOURCE = "tester";
const CURSOR_SEPARATOR = "|";

const SAMPLES_PER_PAGE = 5000;
const REWRITE_BATCH = 500;

/** Requests sent in one append, and whether the store took them. */
interface LogBatch {
  logs: RequestLog[];
  stored: Promise<boolean>;
}

type LogMatch = EventMatch<RequestLog>;
type LogCondition = EventCondition<EventPath<RequestLog>>;

const SUMMARY_FIELDS = [
  "timestamp",
  "method",
  "uri",
  "statusCode",
  "responseTimeMs",
  "error.message",
  "routeId",
  "routeMethod",
  "source",
  "requestId",
  "responseBodySize",
] as const;

const LIST_FIELDS = [
  "timestamp",
  "method",
  "uri",
  "rawPath",
  "statusCode",
  "responseTimeMs",
  "error.message",
  "ip",
  "routeMethod",
  "source",
  "requestId",
] as const;

const SAMPLE_FIELDS = [
  "timestamp",
  "routeMethod",
  "method",
  "uri",
  "statusCode",
  "responseTimeMs",
  "error.message",
] as const;

/** Largest page {@link RequestLogModel.query} will return, scoped or not. */
export const REQUEST_LOG_MAX_LIMIT = 200;

/** A cursor {@link cursorText} wrote, or undefined. */
function decodeCursor(raw?: string) {
  if (!raw) return undefined;
  const separator = raw.indexOf(CURSOR_SEPARATOR);
  if (separator < 0) return undefined;
  const time = new Date(raw.slice(0, separator));
  const id = raw.slice(separator + 1);
  if (Number.isNaN(+time) || id === "") return undefined;
  return { time, id };
}

function cursorText(next: { time: Date; id: string } | undefined) {
  return next
    ? `${next.time.toISOString()}${CURSOR_SEPARATOR}${next.id}`
    : null;
}

function asRow<
  Event extends {
    responseTimeMs?: number | null;
    error?: { message: string };
  },
>({ error, ...event }: Event) {
  return {
    ...event,
    responseTimeMs: event.responseTimeMs ?? null,
    errorMessage: error?.message ?? null,
  };
}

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
  if (filters.testerOnly) {
    yield { field: "source", op: "eq", value: TESTER_SOURCE };
  }
  if (routeId) yield { field: "routeId", op: "eq", value: routeId };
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

function matchOf(filters: RequestLogFilters): LogMatch {
  return {
    from: filters.since,
    to: filters.until,
    filter: [...conditionsOf(filters)],
  };
}

function pageOf(filters: RequestLogFilters) {
  return {
    ...matchOf(filters),
    after: decodeCursor(filters.cursor),
    limit: Math.min(filters.limit ?? DEFAULT_LIMIT, REQUEST_LOG_MAX_LIMIT),
  };
}

/** The logged requests, read and written through the project's event store. */
export class RequestLogModel {
  private get events() {
    return GetEventStream(RequestLog);
  }

  /** The last append sent, which the next one waits for. */
  private lastAppend: Promise<unknown> = Promise.resolve();
  private nextBatch?: LogBatch;

  /**
   * Stores one request, with the others that came while the last append ran: a
   * store may take 200 ms per append, whatever it holds. A store may refuse a
   * whole batch for one of its requests, so each is then sent again alone. The
   * request is readable within a few seconds, not at once: what must be told
   * about it is told from `log` itself.
   */
  async append(log: RequestLog): Promise<void> {
    this.nextBatch ??= this.openBatch();
    const { logs, stored } = this.nextBatch;
    logs.push(log);
    if (!(await stored)) await this.events.append([log]);
  }

  private openBatch(): LogBatch {
    const logs: RequestLog[] = [];
    const stored = this.lastAppend
      .then(() => {
        this.nextBatch = undefined;
        return this.events.append(logs);
      })
      .then(
        () => true,
        () => false,
      );
    this.lastAppend = stored;
    return { logs, stored };
  }

  /** One request in full. */
  async get(id: string): Promise<RequestLog | undefined> {
    const { events } = await this.events.read({
      filter: [{ field: "_id", op: "eq", value: id }],
      limit: 1,
    });
    return events[0];
  }

  async query(filters: RequestLogFilters): Promise<RequestLogPage> {
    const { events, next } = await this.events.read(pageOf(filters));
    return { results: events, nextCursor: cursorText(next) };
  }

  /**
   * The page {@link query} returns, as summaries: read without the headers and
   * the bodies.
   */
  async querySummary(
    filters: RequestLogFilters,
  ): Promise<RequestLogSummaryPage> {
    const { events, next } = await this.events.read({
      ...pageOf(filters),
      fields: SUMMARY_FIELDS,
    });
    return { results: events.map(asRow), nextCursor: cursorText(next) };
  }

  /** One request by its id, as a summary. */
  async summaryById(id: string): Promise<RequestLogSummaryRow | undefined> {
    const { events } = await this.events.read({
      filter: [{ field: "_id", op: "eq", value: id }],
      limit: 1,
      fields: SUMMARY_FIELDS,
    });
    return events.map(asRow)[0];
  }

  /**
   * One page of the rows matching `filters`, by offset: what a table view over
   * the logs pages through. The DMS table loads more rows by asking for a larger
   * page from the first row, so the page goes up to
   * `REQUEST_LOG_LIST_MAX_ROWS`.
   */
  async rows(
    filters: RequestLogFilters,
    options: RequestLogListOptions,
  ): Promise<RequestLogListItem[]> {
    const { events } = await this.events.read({
      ...matchOf(filters),
      sort: { field: options.sortKey, direction: options.sortDirection },
      offset: Math.max(0, options.offset ?? 0),
      limit: Math.min(
        options.limit ?? DEFAULT_LIMIT,
        REQUEST_LOG_LIST_MAX_ROWS,
      ),
      fields: LIST_FIELDS,
    });
    return events.map(asRow);
  }

  /** The page {@link rows} returns, with its total. A limit of 0 asks for the total alone. */
  async list(
    filters: RequestLogFilters,
    options: RequestLogListOptions,
  ): Promise<RequestLogListPage> {
    const [results, total] = await Promise.all([
      options.limit === 0 ? [] : this.rows(filters, options),
      this.events.count(matchOf(filters)),
    ]);
    return { results, total };
  }

  /**
   * How many rows match `filters`, per status code, by one count of the store.
   * The Tester's requests are counted, as {@link list} does.
   */
  async statusTotals(filters: RequestLogFilters): Promise<StatusTotal[]> {
    const groups = await this.events.aggregate({
      ...matchOf(filters),
      groupBy: { statusCode: "statusCode" },
      measures: { requests: "count" },
    });
    return groups.map(({ statusCode, requests }) => ({
      statusCode: statusCode ?? 0,
      requests,
    }));
  }

  /**
   * Every row matching `filters`, reduced to the fields aggregations read. The
   * Tester's requests are left out: they are logged, not counted (see
   * RequestLogSource).
   */
  async samples(filters: RequestLogFilters): Promise<RequestLogSample[]> {
    const samples: RequestLogSample[] = [];
    const pages = this.events.export({
      ...matchOf({ ...filters, apiTrafficOnly: true }),
      fields: SAMPLE_FIELDS,
      pageSize: SAMPLES_PER_PAGE,
    });
    for await (const events of pages) {
      for (const event of events) {
        samples.push({
          timestamp: event.timestamp,
          method: event.routeMethod ?? event.method,
          uri: event.uri,
          statusCode: event.statusCode,
          responseTimeMs: event.responseTimeMs ?? null,
          errorMessage: event.error?.message,
        });
      }
    }
    return samples;
  }

  /**
   * The rows matching `filters`, counted by the store per route, minute and
   * status code: what a count over days reads instead of every row. The
   * Tester's requests are left out, as in `samples`.
   */
  async statusCounts(
    filters: RequestLogFilters,
  ): Promise<RequestLogStatusCount[]> {
    const groups = await this.events.aggregate({
      ...matchOf({ ...filters, apiTrafficOnly: true }),
      groupBy: {
        routeMethod: "routeMethod",
        method: "method",
        uri: "uri",
        minute: { every: "minute" },
        statusCode: "statusCode",
      },
      measures: { requests: "count" },
    });
    const counts = new Map<string, RequestLogStatusCount>();
    for (const group of groups) {
      const method = group.routeMethod ?? group.method ?? "";
      const uri = group.uri ?? "";
      const minute = group.minute.getTime();
      const statusCode = group.statusCode ?? 0;
      const key = `${method} ${minute} ${statusCode} ${uri}`;
      const known = counts.get(key);
      if (known) known.requests += group.requests;
      else {
        const { requests } = group;
        counts.set(key, { method, uri, minute, statusCode, requests });
      }
    }
    return [...counts.values()];
  }

  /**
   * The rows matching `filters`, grouped by the store on their status and error
   * message. The Tester's requests are left out, as in `samples`.
   */
  async errorGroups(
    filters: RequestLogFilters,
  ): Promise<RequestLogErrorGroup[]> {
    const rows = await this.events.aggregate({
      ...matchOf({ ...filters, apiTrafficOnly: true }),
      groupBy: { status: "statusCode", message: "error.message" },
      measures: {
        count: "count",
        first: { min: "timestamp" },
        last: { max: "timestamp" },
      },
    });
    return rows.flatMap(({ status, message, count, first, last }) =>
      status === null || !first || !last
        ? []
        : {
            status,
            message: isString(message) ? message : null,
            count,
            first,
            last,
          },
    );
  }

  /**
   * Keeps the requests that mention a deleted member (see
   * {@link mentionsMember}) and replaces what identifies them: the client
   * address and agent, the request id, the headers, the query, the path
   * parameters, the raw path (back to its route; a path no route matched is
   * replaced as is its `uri`) and the bodies and error. The store cannot search
   * inside headers and queries, so the requests are read here, from `since`
   * when given. Returns the requests changed.
   */
  async pseudonymiseMember(
    member: DeletedMember,
    since?: Date,
  ): Promise<number> {
    const idsByPath = new Map<string | null, string[]>();
    let found = 0;
    const pages = this.events.export({
      from: since,
      pageSize: logsPerPage(),
    });
    for await (const events of pages) {
      for (const event of events) {
        if (!mentionsMember(event, member)) continue;
        found += 1;
        const path = pathWithoutMember(event, member);
        const ids = idsByPath.get(path) ?? [];
        ids.push(event._id);
        idsByPath.set(path, ids);
      }
    }
    for (const [path, ids] of idsByPath) {
      const set = pseudonymisedFields(path);
      for (let start = 0; start < ids.length; start += REWRITE_BATCH) {
        const value = ids.slice(start, start + REWRITE_BATCH);
        await this.events.rewrite({
          filter: [{ field: "_id", op: "in", value }],
          set,
        });
      }
    }
    return found;
  }
}

/** The one {@link RequestLogModel}: caches tell their source by identity. */
export const requestLogs = new RequestLogModel();
