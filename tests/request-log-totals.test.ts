import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAggregateCache } from "@/services/aggregate-cache";
import { listRequestLogs } from "@/services/request-log/list";

function fakeModel() {
  return {
    rows: async () => [],
    statusTotals: vi.fn(async () => [
      { statusCode: 200, requests: 2 },
      { statusCode: 302, requests: 4 },
      { statusCode: 404, requests: 1 },
    ]),
  };
}

describe("the totals of a request table", () => {
  beforeEach(clearAggregateCache);
  afterEach(() => vi.useRealTimers());

  it("counts the period once for the list and the tabs of a load, and again for the next one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-07T15:00:00.000Z"));
    const model = fakeModel();
    const load = () =>
      Promise.all(
        ["", "is:2xx", "is:4xx", "is:5xx"].map(async (tab) => {
          vi.advanceTimersByTime(20);
          const query = { preset: "last-24h", filter_statusClass: tab };
          return (await listRequestLogs(model, query, null)).total;
        }),
      );
    expect(await load()).toEqual([7, 2, 1, 0]);
    expect(model.statusTotals).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(1_000);
    model.statusTotals.mockResolvedValue([{ statusCode: 500, requests: 4 }]);
    expect(await load()).toEqual([4, 0, 0, 4]);
    expect(model.statusTotals).toHaveBeenCalledTimes(2);
  });

  it("counts apart what another period, search, scope or Tester user narrows", async () => {
    const model = fakeModel();
    const queries = [
      { preset: "last-24h" },
      { preset: "last-hour" },
      { preset: "last-24h", search: "orders" },
      { preset: "last-24h", filter_since: "is:2026-10-07T14:00:00.000Z" },
      { from: "2026-10-01T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" },
      { from: "2026-10-02T00:00:00.000Z", to: "2026-10-05T00:00:00.000Z" },
    ];
    for (const query of queries) await listRequestLogs(model, query, null);
    await listRequestLogs(model, queries[0], new Set(["GET:/api/orders"]));
    for (const testerOf of ["digest-1", "digest-2"]) {
      await listRequestLogs(model, queries[0], null, { testerOf });
    }
    expect(model.statusTotals).toHaveBeenCalledTimes(queries.length + 3);
  });
});
