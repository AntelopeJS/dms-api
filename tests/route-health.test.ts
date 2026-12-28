import { describe, expect, it } from "vitest";
import type { RequestLogSample } from "@/db/models/request_log.model";
import { evaluateHealth } from "@/services/health-rules";
import { callsByRoute, minutesOf } from "@/services/route-calls";
import {
  computeRouteHealth,
  evaluateRoutes,
  issueOf,
  routesNeedingAttention,
} from "@/services/route-health";
import { addSample, emptyBucket, sumBuckets } from "@/services/traffic";
import { MS_PER_DAY, MS_PER_MINUTE } from "@/types";

const NOW = new Date("2026-10-07T12:00:00.000Z");
const LOOKBACK = { from: new Date(NOW.getTime() - MS_PER_DAY), to: NOW };
const SLOW_MS = 1000;

/** `minutesAgo` minutes before NOW. */
function ago(minutesAgo: number): Date {
  return new Date(NOW.getTime() - minutesAgo * MS_PER_MINUTE);
}

function sample(
  uri: string,
  statusCode: number,
  timestamp: Date = ago(1),
  responseTimeMs: number | null = 50,
  {
    errorMessage,
    method = "GET",
  }: { errorMessage?: string; method?: string } = {},
): RequestLogSample {
  return {
    timestamp,
    method,
    uri,
    statusCode,
    responseTimeMs,
    errorMessage,
  };
}

/** `count` calls spread one per `every` minutes, the newest `from` minutes ago. */
function steady(
  uri: string,
  count: number,
  from: number,
  every = 1,
  { statusCode = 200, responseTimeMs = 50 } = {},
): RequestLogSample[] {
  return Array.from({ length: count }, (_, index) =>
    sample(uri, statusCode, ago(from + index * every), responseTimeMs),
  );
}

function byTime(samples: RequestLogSample[]): RequestLogSample[] {
  return samples.toSorted((a, b) => +a.timestamp - +b.timestamp);
}

function judge(samples: RequestLogSample[], withSlow = true, at = NOW) {
  const known = samples.filter(({ timestamp }) => timestamp < at);
  const minutes = [...callsByRoute(byTime(known)).values()].map((calls) =>
    minutesOf(calls, SLOW_MS),
  );
  const from = new Date(at.getTime() - MS_PER_DAY);
  return evaluateHealth(minutes, { from, to: at }, withSlow);
}

describe("evaluateHealth", () => {
  it("is idle without a call and operational on clean traffic", () => {
    expect(judge([]).verdict).toBe("idle");
    expect(judge(steady("/a", 100, 0)).verdict).toBe("operational");
  });

  it("shrugs off one 500 among thousands of calls", () => {
    const samples = [
      ...steady("/a", 2000, 0, 0.005),
      sample("/a", 500, ago(3)),
    ];
    expect(judge(samples).verdict).toBe("operational");
  });

  it("is degraded from 1 % of 5xx, since the first of them", () => {
    const samples = [
      ...steady("/a", 300, 0, 0.1),
      sample("/a", 500, ago(10)),
      sample("/a", 500, ago(5)),
      sample("/a", 500, ago(2)),
    ];
    const health = judge(samples);
    expect(health.verdict).toBe("degraded");
    expect(health.incident?.start).toEqual(ago(10));
    expect(health.incident?.end).toBeNull();
    expect(health.durationMs).toBe(10 * MS_PER_MINUTE);
  });

  it("is down from 20 % of 5xx over the last 5 minutes", () => {
    const samples = [
      ...steady("/a", 40, 0, 0.1),
      ...steady("/a", 20, 0, 0.2, { statusCode: 500 }),
    ];
    expect(judge(samples).verdict).toBe("down");
  });

  it("dates a degraded verdict that follows a down one from the end of the down one", () => {
    const errors = (count: number, minutesAgo: number) =>
      Array.from({ length: count }, () => sample("/a", 500, ago(minutesAgo)));
    const until = (minutesAgo: number) =>
      judge(
        [...steady("/a", 600, 0, 0.1), ...errors(2, 20), ...errors(15, 14)],
        true,
        ago(minutesAgo),
      );
    const before = until(16);
    const after = until(3);
    expect([before.verdict, until(13).verdict, after.verdict]).toEqual([
      "degraded",
      "down",
      "degraded",
    ]);
    expect(after.durationMs).toBeLessThan(11 * MS_PER_MINUTE);
    expect(after.incident?.start).toEqual(before.incident?.start);
  });

  it("recovers for 15 minutes once the errors stop, then is operational", () => {
    const burst = (minutesAgo: number) => [
      ...steady("/a", 600, 0, 0.1),
      ...steady("/a", 10, minutesAgo, 0.1, { statusCode: 500 }),
    ];
    const recovered = judge(burst(20));
    expect(
      recovered.verdict,
      "The burst leaves the 15-minute window 15 minutes after it ended.",
    ).toBe("recovered");
    expect(recovered.incident?.end).not.toBeNull();
    expect(judge(burst(45)).verdict).toBe("operational");
  });

  it("is degraded when the p95 reaches the slow threshold", () => {
    const samples = [
      ...steady("/a", 90, 0, 0.1),
      ...steady("/a", 10, 0, 0.1, { responseTimeMs: 1500 }),
    ];
    expect(judge(samples).verdict).toBe("degraded");
    expect(judge(samples, false).verdict).toBe("operational");
  });

  it("never reads a rate off fewer calls than the minimum", () => {
    const samples = [sample("/a", 500, ago(1)), sample("/a", 200, ago(2))];
    expect(judge(samples).verdict).toBe("operational");
  });
});

describe("issueOf", () => {
  const traffic = (requests: number, client = 0, server = 0) => {
    const bucket = emptyBucket(0);
    for (let index = 0; index < requests; index++) {
      const status = index < server ? 500 : index < server + client ? 404 : 200;
      addSample(bucket, { statusCode: status, responseTimeMs: 50 });
    }
    return bucket;
  };

  it("calls a route failing from 1 % of 5xx over enough calls", () => {
    expect(issueOf(traffic(100, 0, 1), SLOW_MS)).toBe("failing");
    expect(issueOf(traffic(10, 0, 5), SLOW_MS)).toBeNull();
  });

  it("flags client errors from 5 % of the calls", () => {
    expect(issueOf(traffic(100, 5), SLOW_MS)).toBe("client-errors");
    expect(issueOf(traffic(100, 4), SLOW_MS)).toBeNull();
  });
});

describe("computeRouteHealth", () => {
  it("groups errors by status and message, the most frequent first", () => {
    const health = computeRouteHealth(
      [
        [
          ...Array.from({ length: 3 }, () =>
            sample("/orders", 422, ago(1), 50, {
              errorMessage: "Out of stock",
              method: "post",
            }),
          ),
          sample("/orders", 400, ago(1), 50, {
            errorMessage: "Cart is empty",
            method: "POST",
          }),
          sample("/orders", 201, ago(1), 50, { method: "POST" }),
        ],
      ],
      SLOW_MS,
    );
    const route = health.get("POST:/orders");
    expect(route?.traffic.requests).toBe(5);
    expect(route?.errors.map((group) => [group.status, group.count])).toEqual([
      [422, 3],
      [400, 1],
    ]);
  });

  it("counts an unmeasured call without a 0 ms duration", () => {
    const route = computeRouteHealth(
      [[sample("/a", 200, ago(1), 100), sample("/a", 500, ago(1), null)]],
      SLOW_MS,
    ).get("GET:/a");
    expect(route?.traffic.requests).toBe(2);
    expect(route?.traffic.timed).toBe(1);
    expect(route?.traffic.minLatency).toBe(100);
  });
});

describe("evaluateRoutes and routesNeedingAttention", () => {
  it("lists failing, recovered, slow then client-error routes, healthy ones out", () => {
    const samples = [
      ...steady("/hook", 100, 0, 0.1),
      ...steady("/hook", 5, 0, 0.5, { statusCode: 500 }),
      ...steady("/old", 300, 0, 0.1),
      ...steady("/old", 5, 20, 0.5, { statusCode: 500 }),
      ...steady("/slow", 30, 0, 1, { responseTimeMs: 2000 }),
      ...steady("/client", 30, 0, 1, { statusCode: 404 }),
      ...steady("/fine", 30, 0, 1),
      sample("/rare", 404, ago(1)),
    ];
    const routes = evaluateRoutes([byTime(samples)], LOOKBACK, SLOW_MS);
    expect(routes.get("GET:/old")?.state).toBe("recovered");
    expect(routes.get("GET:/fine")?.state).toBe("healthy");
    expect(
      routes.get("GET:/rare")?.state,
      "One call is no volume: 100 % of 4xx on it is not a finding.",
    ).toBe("healthy");
    expect(
      routesNeedingAttention(routes.values()).map((route) => route.uri),
    ).toEqual(["/hook", "/old", "/slow", "/client"]);
  });
});

/** One call to each of `count` made-up paths, over the last 20 hours. */
function madeUpPaths(count: number): RequestLogSample[] {
  return Array.from({ length: count }, (_, index) => ({
    ...sample(`/made-up/${index}`, 404, ago((index * 1200) / count), null),
    isStray: true,
  }));
}

/** `samples` as the traffic reads them, one chunk per hour. */
function byHour(samples: RequestLogSample[]): RequestLogSample[][] {
  return Object.values(
    Object.groupBy(byTime(samples), ({ timestamp }) =>
      timestamp.toISOString().slice(0, 13),
    ),
  ).filter((chunk) => chunk !== undefined);
}

describe("the paths no route answers", () => {
  it("are kept apart for the busiest only, whatever their number", () => {
    const rows = [
      ...madeUpPaths(3_000),
      ...steady("/.env", 30, 0, 20, { statusCode: 404 }).map((row) => ({
        ...row,
        isStray: true,
      })),
      ...steady("/orders", 30, 0),
    ];
    const routes = evaluateRoutes(byHour(rows), LOOKBACK, SLOW_MS);
    expect(routes.size).toBeLessThan(110);
    expect(
      routesNeedingAttention(routes.values()).map(({ uri, traffic }) => [
        uri,
        traffic.requests,
      ]),
      "30 calls over 10 hours stand out of 3,000 paths called once each.",
    ).toEqual([["/.env", 30]]);
    const total = sumBuckets([...routes.values()].map((each) => each.traffic));
    expect([total.requests, total.clientErrors]).toEqual([3_060, 3_030]);
  });

  it("are each judged as a route is while they are few", () => {
    const rows = madeUpPaths(5);
    const routes = evaluateRoutes(byHour(rows), LOOKBACK, SLOW_MS);
    expect([...routes.keys()].sort()).toEqual(
      rows.map(({ uri }) => `GET:${uri}`),
    );
  });
});

/**
 * One call every 20 minutes over the day, a burst of 60 × 500 ending
 * `quietMinutes` ago, then the same trickle of 2xx: the window reaches
 * back hours for its 20 calls and holds the burst all along.
 */
function trickleAfterBurst(quietMinutes: number): RequestLogSample[] {
  return [
    ...steady("/refund", 70, 0, 20),
    ...Array.from({ length: 60 }, (_, index) =>
      sample("/refund", 500, ago(quietMinutes + index * 0.01)),
    ),
  ];
}

describe("a route called a few times an hour", () => {
  it("is recovered 15 minutes after its last 5xx, then healthy, like the API", () => {
    const failing = evaluateRoutes(
      [byTime(trickleAfterBurst(10))],
      LOOKBACK,
      SLOW_MS,
    );
    expect(failing.get("GET:/refund")?.state).toBe("failing");

    const recovered = evaluateRoutes(
      [byTime(trickleAfterBurst(20))],
      LOOKBACK,
      SLOW_MS,
    );
    const route = recovered.get("GET:/refund");
    expect(route?.state).toBe("recovered");
    expect(route?.verdict).toBe("recovered");
    expect(
      route?.incident?.end,
      "Back the minute the last 5xx left the 15-minute span.",
    ).toEqual(ago(20 - 15));

    const healthy = evaluateRoutes(
      [byTime(trickleAfterBurst(35))],
      LOOKBACK,
      SLOW_MS,
    );
    expect(healthy.get("GET:/refund")?.state).toBe("healthy");
    expect(healthy.get("GET:/refund")?.incident?.end).toEqual(ago(35 - 15));
  });

  it("gives the windows its verdict was read over", () => {
    const route = evaluateRoutes(
      [byTime(trickleAfterBurst(3))],
      LOOKBACK,
      SLOW_MS,
    ).get("GET:/refund");
    expect(route?.verdict).toBe("down");
    const windows = route?.windows;
    expect(windows?.down.to).toEqual(NOW);
    expect(windows?.down.serverErrors).toBe(60);
    expect(
      windows?.down.requests,
      "Under 20 calls in 5 minutes: both windows reach back for volume.",
    ).toBeGreaterThanOrEqual(20);
    expect(windows?.degraded.from.getTime()).toBeLessThanOrEqual(
      windows?.down.from.getTime() ?? 0,
    );
  });
});
