import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { HTTPResult } from "@antelopejs/interface-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestCapturedTriggerOf } from "@/automation/request-captured";
import { routeRecoveredTriggerOf } from "@/automation/route-recovered";
import { requestLogs } from "@/db";
import { loadRouteHealth } from "@/services/overview";
import { RequestLogCapture } from "@/services/request-log/capture";
import { MS_PER_MINUTE } from "@/types";
import { serveEvents } from "./helpers/events";
import { recorder } from "./helpers/triggers";

/**
 * How late each request in turn becomes readable: an older one often after
 * the ones that follow it.
 */
const DELAYS_MS = [5_000, 0, 3_000, 1_000, 4_500, 200];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00.000Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

/** The end of a request to `path` answered with `status`, as the API hands it to the capture. */
function answered(path: string, status: number) {
  const request = new IncomingMessage(new Socket());
  request.method = "GET";
  new RequestLogCapture().capture({
    rawRequest: request,
    rawResponse: new ServerResponse(request),
    url: new URL(path, "http://localhost"),
    routeParameters: {},
    response: new HTTPResult(status),
  });
}

type CaptureEmission = Parameters<
  Parameters<ReturnType<typeof requestCapturedTriggerOf>["activate"]>[1]
>[0];

type RecoveryEmission = Parameters<
  Parameters<ReturnType<typeof routeRecoveredTriggerOf>["activate"]>[1]
>[0];

describe("requests readable up to 5 seconds late, and out of order", () => {
  it("each fire api.request-captured once", async () => {
    const stored = serveEvents([], DELAYS_MS);
    const { emitted, emit } = recorder<CaptureEmission>();
    const trigger = requestCapturedTriggerOf();
    const handle = await trigger.activate(
      { scope: "all", includeUnmatched: true, maxPerMinute: 600 },
      emit,
    );
    for (let index = 0; index < 60; index += 1) {
      answered(`/webhooks/${index}`, 500);
      await vi.advanceTimersByTimeAsync(700);
    }
    await vi.advanceTimersByTimeAsync(5 * MS_PER_MINUTE);
    await trigger.deactivate(handle);

    expect(stored).toHaveLength(60);
    expect(emitted.map(({ id }) => id).toSorted()).toEqual(
      stored.map(({ _id }) => _id).toSorted(),
    );
  });

  it("each weigh in the health api.route-recovered polls, which fires once", async () => {
    serveEvents([], [0, 0, 0, 0, 5_000]);
    const { emitted, emit } = recorder<RecoveryEmission>();
    const trigger = routeRecoveredTriggerOf(async () => {
      const { routes } = await loadRouteHealth({ logs: requestLogs });
      return { keys: null, routes };
    });
    const handle = await trigger.activate({ intervalSeconds: 10 }, emit);
    for (let index = 0; index < 100; index += 1) {
      const lastToShow = index % 5 === 4;
      answered("/api/orders", lastToShow && index < 50 ? 500 : 200);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await vi.advanceTimersByTimeAsync(40 * MS_PER_MINUTE);
    await trigger.deactivate(handle);

    expect(emitted).toMatchObject([
      { route: "GET /api/orders", requestsLast24h: 100, errorRate: 0.1 },
    ]);
  });
});
