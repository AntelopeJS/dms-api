import {
  GetEventStream,
  type PickedEvent,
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
import { matchOf, type RequestLogFilters } from "./request_log.filters";
import { RequestLog } from "../tables/request_log.table";

export { type DeletedMember, withoutMember } from "./request_log.erasure";
export { type RequestLogFilters } from "./request_log.filters";
export { pathEncoded, requestIdPrefix } from "./request_log.search";
export { type RequestLogStatusClass } from "./request_log.status";

/** One page of requests, each holding `Field` and its `_id` alone. */
export interface RequestLogPage<Field extends keyof RequestLog> {
  results: PickedEvent<RequestLog, Field>[];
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
  /**
   * No route answered the request: `uri` is the path its sender chose, empty
   * past {@link LONGEST_STRAY_PATH} characters unless the answer was a 5xx.
   */
  isStray?: boolean;
  statusCode: number;
  /** Null when the duration was not measured (see `RequestLog`). */
  responseTimeMs: number | null;
  errorMessage?: string;
}

/**
 * The slices of time calls are counted in: minutes, or hours that start at
 * `origin` and every hour before and after it.
 */
export type CountSlices = { every: "minute" } | { every: "hour"; origin: Date };

/**
 * The calls of one route in one slice of time answered with one status code.
 * Those no route answered are counted together, `method` and `uri` empty.
 */
export interface RequestLogStatusCount {
  /** Method of the route the request reached (`routeMethod ?? method`). */
  method: string;
  uri: string;
  isStray?: boolean;
  /** Start of the slice, a minute by default, in milliseconds since the UNIX epoch. */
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
const CURSOR_SEPARATOR = "|";

const SAMPLES_PER_PAGE = 5000;
/** Longest path kept with each request no route answered. */
const LONGEST_STRAY_PATH = 256;
const REWRITE_BATCH = 500;

/** Requests sent in one append, and whether the store took them. */
interface LogBatch {
  logs: RequestLog[];
  stored: Promise<boolean>;
}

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
  "routeId",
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

function pageOf(filters: RequestLogFilters) {
  return {
    ...matchOf(filters),
    after: decodeCursor(filters.cursor),
    limit: Math.min(filters.limit ?? DEFAULT_LIMIT, REQUEST_LOG_MAX_LIMIT),
  };
}

/**
 * The path a sample keeps. A sender picks the length of a path no route answers,
 * and a sample stays in memory for a day: a long one is dropped, but where the
 * journal names it, on a 5xx.
 */
function samplePathOf({
  uri,
  routeId,
  statusCode,
}: Pick<RequestLog, "uri" | "routeId" | "statusCode">): string {
  const isDropped =
    !routeId && statusCode < 500 && uri.length > LONGEST_STRAY_PATH;
  return isDropped ? "" : uri;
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

  /** One page of the requests matching `filters`, newest first, reading `fields` alone. */
  async query<const Field extends keyof RequestLog>(
    filters: RequestLogFilters,
    fields: readonly Field[],
  ): Promise<RequestLogPage<Field>> {
    const { events, next } = await this.events.read({
      ...pageOf(filters),
      fields,
    });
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
          uri: samplePathOf(event),
          isStray: !event.routeId,
          statusCode: event.statusCode,
          responseTimeMs: event.responseTimeMs ?? null,
          errorMessage: event.error?.message,
        });
      }
    }
    return samples;
  }

  /**
   * The rows matching `filters`, counted by the store per route, slice of time
   * and status code: what a count over days reads instead of every row. The
   * requests no route answered make one count per slice and status code: the
   * store returns no row per path. The Tester's requests are left out, as in
   * `samples`.
   */
  async statusCounts(
    filters: RequestLogFilters,
    slices: CountSlices = { every: "minute" },
  ): Promise<RequestLogStatusCount[]> {
    const traffic = { ...filters, apiTrafficOnly: true };
    const [groups, strays] = await Promise.all([
      this.events.aggregate({
        ...matchOf({ ...traffic, isStray: false }),
        groupBy: {
          routeMethod: "routeMethod",
          method: "method",
          uri: "uri",
          minute: slices,
          statusCode: "statusCode",
        },
        measures: { requests: "count" },
      }),
      this.events.aggregate({
        ...matchOf({ ...traffic, isStray: true }),
        groupBy: { minute: slices, statusCode: "statusCode" },
        measures: { requests: "count" },
      }),
    ]);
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
    return [
      ...counts.values(),
      ...strays.map(({ minute, statusCode, requests }) => ({
        method: "",
        uri: "",
        isStray: true,
        minute: minute.getTime(),
        statusCode: statusCode ?? 0,
        requests,
      })),
    ];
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
   * address and agent, the request id, the Tester's user, the headers, the
   * query, the path parameters, the raw path (back to its route; a path no
   * route matched is replaced as is its `uri`) and the bodies and error. The
   * store cannot search inside headers and queries, so the requests are read
   * here, from `since` when given. Returns the requests changed.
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
