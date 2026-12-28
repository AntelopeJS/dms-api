import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setConfig } from "@/config";
import type { RequestLogFilters } from "@/db/models/request_log.model";
import { clearAggregateCache } from "@/services/aggregate-cache";
import {
  listRequestLogs,
  type RequestLogListOptions,
  type SourceQuery,
} from "@/services/request-log/list";
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from "@/types";

const NOW = Date.parse("2026-10-07T15:01:30.000Z");
const REFRESH_MS = 5_000;
const SETTLED_LIFE_MS = 5 * MS_PER_MINUTE;
const WEEK = { preset: "last-7-days" };
const ALL = { preset: "all" };

interface Logged {
  at: number;
  statusCode: number;
  path: string;
  readableAt: number;
}

/** A store of requests that counts them as the event store does, over `[since, until)`. */
function requestStore() {
  let logs: Logged[] = [];
  let read = 0;
  const matching = ({ since, until, search = "" }: RequestLogFilters) =>
    logs.filter(
      ({ at, path, readableAt }) =>
        readableAt <= Date.now() &&
        at >= (since?.getTime() ?? 0) &&
        at < (until?.getTime() ?? Infinity) &&
        path.includes(search),
    );
  const model = {
    rows: async () => [],
    statusTotals: vi.fn(async (filters: RequestLogFilters) => {
      const totals = new Map<number, number>();
      const matched = matching(filters);
      read += matched.length;
      for (const { statusCode } of matched) {
        totals.set(statusCode, (totals.get(statusCode) ?? 0) + 1);
      }
      return [...totals].map(([statusCode, requests]) => ({
        statusCode,
        requests,
      }));
    }),
  };
  return {
    model,
    log(ageMs: number, fields: Partial<Logged> = {}): void {
      const at = Date.now() - ageMs;
      logs.push({
        at,
        statusCode: 200,
        path: "/api/orders",
        readableAt: at,
        ...fields,
      });
    },
    logEvery(stepMs: number, spanMs: number): void {
      for (let age = 0; age < spanMs; age += stepMs) this.log(age);
    },
    purge(retentionMs: number): void {
      logs = logs.filter(({ at }) => at >= Date.now() - retentionMs);
    },
    rename(from: string, to: string): void {
      for (const log of logs) if (log.path === from) log.path = to;
    },
    since(at: number): number {
      return matching({ since: new Date(at) }).length;
    },
    /** How many requests the counts since the last call went through. */
    read(): number {
      const since = read;
      read = 0;
      return since;
    },
    async total(query: SourceQuery): Promise<number> {
      return (await listRequestLogs(model, query, null)).total;
    },
  };
}

let store: ReturnType<typeof requestStore>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  clearAggregateCache();
  store = requestStore();
});

afterEach(() => {
  vi.useRealTimers();
  setConfig();
});

describe("the totals of a live request table", () => {
  it("counts the period once for the list and the tabs of a load, and shows a new request at the next one", async () => {
    store.log(3 * MS_PER_HOUR);
    store.log(2 * MS_PER_HOUR, { statusCode: 302 });
    store.log(MS_PER_HOUR, { statusCode: 404 });
    const load = () =>
      Promise.all(
        ["", "is:2xx", "is:4xx", "is:5xx"].map(async (tab) => {
          vi.advanceTimersByTime(20);
          return store.total({ preset: "last-24h", filter_statusClass: tab });
        }),
      );
    expect(await load()).toEqual([3, 1, 1, 0]);
    expect(store.read()).toBe(3);

    store.log(0, { statusCode: 500 });
    vi.advanceTimersByTime(1_000);
    expect(await load()).toEqual([4, 1, 1, 1]);
  });

  it.each([
    { preset: "last-24h", span: MS_PER_DAY },
    { preset: "last-7-days", span: 7 * MS_PER_DAY },
    { preset: "last-30-days", span: 30 * MS_PER_DAY },
  ])(
    "counts every request of $preset at each live refresh as the period moves, reading a few minutes of them",
    async ({ preset, span }) => {
      store.logEvery(MS_PER_MINUTE, span + MS_PER_HOUR);
      expect(await store.total({ preset })).toBe(store.since(NOW - span));
      store.read();

      let refreshes = 0;
      while (Date.now() < NOW + 3 * SETTLED_LIFE_MS) {
        vi.advanceTimersByTime(REFRESH_MS);
        store.log(0);
        refreshes += 1;
        const total = await store.total({ preset });
        expect(total).toBe(store.since(Date.now() - span));
      }

      const settledCounts = 3 * (span / MS_PER_MINUTE);
      const endsOfOneRefresh = 100;
      expect(store.read()).toBeLessThan(
        settledCounts + refreshes * endsOfOneRefresh,
      );
    },
  );

  it.each([20_000, 60_000])(
    "counts a request readable %i ms late as soon as it is",
    async (late) => {
      while (Date.now() < NOW + 2 * SETTLED_LIFE_MS) {
        vi.advanceTimersByTime(REFRESH_MS);
        store.log(0, { readableAt: Date.now() + late });
        const total = await store.total(WEEK);
        expect(total).toBe(store.since(NOW - MS_PER_DAY));
      }
    },
  );

  it("counts within 5 minutes a request readable later than that", async () => {
    store.log(MS_PER_HOUR, { readableAt: NOW + REFRESH_MS });
    expect(await store.total(WEEK)).toBe(0);

    vi.advanceTimersByTime(SETTLED_LIFE_MS);

    expect(await store.total(WEEK)).toBe(1);
  });
});

describe("the totals of a request table whose period changes", () => {
  it("counts every request kept across the nightly purge", async () => {
    const retention = 30 * MS_PER_DAY;
    store.logEvery(MS_PER_MINUTE, retention + MS_PER_DAY);
    expect(await store.total(ALL)).toBe(store.since(0));

    vi.advanceTimersByTime(3 * MS_PER_MINUTE);
    store.purge(retention);

    expect(await store.total(ALL)).toBe(store.since(0));
    expect(store.since(0)).toBeLessThanOrEqual(retention / MS_PER_MINUTE);
  });

  it.each([ALL, { preset: "last-30-days" }])(
    "follows a lowered retention and its purge at once, then a raised one within 5 minutes: %o",
    async (query) => {
      const month = 30 * MS_PER_DAY;
      const week = 7 * MS_PER_DAY;
      store.logEvery(MS_PER_HOUR, 40 * MS_PER_DAY);
      const kept = (retention: number) =>
        store.since(query === ALL ? 0 : Date.now() - retention);
      expect(await store.total(query)).toBe(kept(month));

      setConfig({ requestLogRetention: week });
      vi.advanceTimersByTime(REFRESH_MS);
      expect(await store.total(query)).toBe(kept(week));

      store.purge(week);
      vi.advanceTimersByTime(REFRESH_MS);
      expect(await store.total(query)).toBe(kept(week));

      setConfig({ requestLogRetention: month });
      vi.advanceTimersByTime(SETTLED_LIFE_MS);
      expect(await store.total(query)).toBe(kept(month));
    },
  );

  it("counts from an incident's start until the period passes it", async () => {
    const span = 7 * MS_PER_DAY;
    const start = NOW - span + 2 * MS_PER_MINUTE;
    const query = {
      ...WEEK,
      filter_since: `is:${new Date(start).toISOString()}`,
    };
    for (let age = -10; age < 10; age += 1) {
      store.log(span + age * 30_000);
    }
    while (Date.now() < NOW + SETTLED_LIFE_MS) {
      const since = Math.max(start, Date.now() - span);
      expect(await store.total(query)).toBe(store.since(since));
      vi.advanceTimersByTime(30_000);
    }
  });

  it("counts again what an erasure rewrote while it was being counted", async () => {
    store.log(MS_PER_DAY, { path: "/api/members/jane" });
    const query = { ...WEEK, search: "jane" };
    const { promise: slowness, resolve: endCounts } =
      Promise.withResolvers<void>();
    const count = store.model.statusTotals.getMockImplementation();
    store.model.statusTotals.mockImplementation(async (filters) => {
      const totals = (await count?.(filters)) ?? [];
      await slowness;
      return totals;
    });
    const before = store.total(query);
    await Promise.resolve();

    store.rename("/api/members/jane", "/api/members/:id");
    clearAggregateCache();
    endCounts();

    expect(await before).toBe(1);
    expect(await store.total(query)).toBe(0);
  });
});

describe("the counts a request table asks for", () => {
  it("starts the counts of a first load together", async () => {
    store.model.statusTotals.mockReturnValue(new Promise(() => undefined));
    void store.total(WEEK);
    await Promise.resolve();
    expect(store.model.statusTotals).toHaveBeenCalledTimes(3);
  });

  it.each<SourceQuery>([
    { preset: "last-hour" },
    { ...WEEK, liveHeldAt: "2026-10-07T15:00:00.000Z" },
    { ...WEEK, filter_until: "is:2026-10-07T15:00:00.000Z" },
    { ...WEEK, requestId: "6f1c" },
    { ...WEEK, search: "60035cef" },
    { ...WEEK, filter_since: "is:2026-10-07T14:30:00.000Z" },
    { from: "2026-10-01T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" },
  ])("counts in one read, at each load, %o", async (query) => {
    for (const load of [1, 2]) {
      await store.total(query);
      expect(store.model.statusTotals).toHaveBeenCalledTimes(load);
      vi.advanceTimersByTime(REFRESH_MS);
    }
  });

  it("keeps apart what another period, search, route, scope, slowness or Tester user narrows", async () => {
    const countsOf = async (
      query: SourceQuery,
      keys: Set<string> | null = null,
      options: RequestLogListOptions = {},
    ) => {
      store.model.statusTotals.mockClear();
      await listRequestLogs(store.model, query, keys, options);
      return store.model.statusTotals.mock.calls.length;
    };
    const counts = [
      await countsOf(WEEK),
      await countsOf({ preset: "last-24h" }),
      await countsOf(ALL),
      await countsOf({ ...WEEK, search: "orders" }),
      await countsOf({ ...WEEK, filter_route: "is:GET /api/orders" }),
      await countsOf({
        ...WEEK,
        filter_since: "is:2026-10-05T14:00:00.000Z",
      }),
      await countsOf({ ...WEEK, filter_slow: "is:true" }),
      await countsOf(WEEK, new Set(["GET:/api/orders"])),
      await countsOf(WEEK, null, { testerOf: "digest-1" }),
      await countsOf(WEEK, null, { testerOf: "digest-2" }),
    ];
    expect(counts).toEqual(counts.map(() => 3));
    expect(await countsOf(WEEK)).toBe(0);
  });
});
