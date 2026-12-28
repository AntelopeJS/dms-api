import { normalizeRoutePath } from "@/db/tables/routes_statistics.table";
import {
  isWindowPreset,
  PERIOD_QUERY_KEY,
  RANGE_QUERY_KEYS,
  type TimeRange,
  type TimeWindow,
  type WindowPreset,
} from "./window";

const MODULE_BASE = "/modules/api";

/** Key of the request table on the logs page: its URL parameters carry it. */
const LOGS_TABLE_KEY = "requests";

/** Status-class tabs of the request table, as their ids. */
export type StatusTab = "2xx" | "4xx" | "5xx";

/** The request table's tab listing every status. */
const ALL_TAB = "all";

/** The logs page's "All time" period: every request kept. */
const ALL_TIME = "all";

/** The page a link to the logs leaves from, which the logs page names. */
type LinkOrigin = "overview" | "routes";

/** The period a link opens on: a preset, or the window of a figure. */
type LinkPeriod = WindowPreset | Pick<TimeWindow, "preset" | "from" | "to">;

export interface LogsLinkOptions {
  /** `METHOD /path` of a route. */
  route?: string;
  /** A path exactly as requested (`/api/orders/42`). */
  path?: string;
  tab?: StatusTab;
  /** The highest status listed: 399 for the calls that did not fail. */
  statusMax?: number;
  /** An error message the requests must carry. */
  error?: string;
  /** The `x-request-id` the request was sent with. */
  requestId?: string;
  slow?: boolean;
  /**
   * The period the figure that links here was computed over, so the logs
   * open on the same requests: the page's `PeriodSelector` reads it from
   * `?api.period=last-24h`, or a custom range from `?api.from=` and
   * `?api.to=`. Without one, a link that names a range or a request ID opens
   * on "All time", and any other on the user's last choice.
   */
  period?: LinkPeriod | null;
  /**
   * A range the requests must fall in, `[from, to)`: an incident's requests,
   * not the whole window's. A linked filter (`?since=` / `?until=`, ISO
   * timestamps) that narrows the page's period and never widens it. Either
   * bound may be left open.
   */
  range?: Partial<TimeRange>;
  /** Where the link leaves from: "Last 24 hours · from Overview". */
  from?: LinkOrigin;
}

function withQuery(path: string, query: Record<string, string>): string {
  const search = new URLSearchParams(query).toString();
  return search ? `${path}?${search}` : path;
}

function setPeriod(query: Record<string, string>, period: LinkPeriod): void {
  if (isWindowPreset(period)) {
    query[PERIOD_QUERY_KEY] = period;
  } else if (period.preset) {
    query[PERIOD_QUERY_KEY] = period.preset;
  } else {
    query[RANGE_QUERY_KEYS.from] = period.from.toISOString();
    query[RANGE_QUERY_KEYS.to] = period.to.toISOString();
  }
}

/**
 * `METHOD /path`: how a route is named in a URL, by its canonical path (a
 * handler at `/api/orders/` is `GET /api/orders`).
 */
export function routeRef(method: string, uri: string): string {
  return `${method.toUpperCase()} ${normalizeRoutePath(uri)}`;
}

export function settingsLink(): string {
  return `${MODULE_BASE}/settings`;
}

/** The Overview, on a period when one is named. */
export function overviewLink(period?: WindowPreset | null): string {
  return withQuery(
    `${MODULE_BASE}/overview`,
    period ? { [PERIOD_QUERY_KEY]: period } : {},
  );
}

/** One captured request, open in the drawer of the request logs. */
export function requestLink(id: string): string {
  return withQuery(`${MODULE_BASE}/logs`, { record: id });
}

/**
 * A link to the request logs. Every drill-down the console's pages offer
 * ("View 14 server errors", "Open route", "Same error") is a URL like this,
 * so it can be shared, reloaded and opened in a new tab. One that narrows the
 * rows (a route, a path, an error, an incident's range) opens the "All" tab
 * unless it names another: the table would open on the tab kept from the last
 * visit and hide most of what the link names. The table reads its tab from the
 * URL when it mounts, which a link followed in the browser does: the tab has
 * to be in the link.
 */
export function logsLink(options: LogsLinkOptions = {}): string {
  const filters = {
    route: options.route,
    path: options.path,
    statusMax: options.statusMax?.toString(),
    error: options.error,
    requestId: options.requestId,
    since: options.range?.from?.toISOString(),
    until: options.range?.to?.toISOString(),
  };
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value) query[key] = value;
  }
  const narrows = Object.keys(query).length > 0;
  if (options.slow) query.slow = "true";
  if (options.period) setPeriod(query, options.period);
  else if (options.range || options.requestId) {
    query[PERIOD_QUERY_KEY] = ALL_TIME;
  }
  if (options.from) query.from = options.from;
  const tab = options.tab ?? (narrows ? ALL_TAB : undefined);
  if (tab) query[`${LOGS_TABLE_KEY}.tab`] = tab;
  return withQuery(`${MODULE_BASE}/logs`, query);
}

/** The server errors of the last 24 hours, from the Overview. */
export function serverErrorsLink(): string {
  return logsLink({ tab: "5xx", period: "last-24h", from: "overview" });
}

export function routeLink(
  route: string,
  tab?: string,
  period?: LinkPeriod | null,
): string {
  const query: Record<string, string> = {};
  query.route = route;
  if (tab) query.tab = tab;
  if (period) setPeriod(query, period);
  return withQuery(`${MODULE_BASE}/routes`, query);
}

/**
 * Slots of the Routes page's tabs: the DMS Tab keeps its open tab in the URL
 * by its slot (`?tab=tester`), the first one by nothing at all.
 */
export const ROUTE_TABS = {
  statistics: "statistics",
  documentation: "documentation",
  tester: "tester",
} as const;

/** The Tester of a route, ready to call it. */
export function testerLink(route: string): string {
  return routeLink(route, ROUTE_TABS.tester);
}

export function routesLink(): string {
  return `${MODULE_BASE}/routes`;
}
