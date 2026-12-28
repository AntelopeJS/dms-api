import { ImplementInterface } from "@antelopejs/interface-core";
import { Logging } from "@antelopejs/interface-core/logging";
import {
  PublishMessage,
  type PublishMessageOptions,
} from "@antelopejs/interface-dms/realtime";
import { internal } from "@antelopejs/interface-event-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stop } from "@/index";
import { recordLiveRequest } from "@/services/live-feed";
import { drainCaptures } from "@/services/request-log/capture";
import { LIVE_REQUESTS_TOPIC } from "@/types";
import { answered } from "./helpers/capture";

const published: Array<{
  topic: string;
  type: string;
  payload: PublishMessageOptions["payload"];
}> = [];
let brokerFailure: Error | undefined;

ImplementInterface(
  { PublishMessage },
  {
    PublishMessage: (
      topic: string,
      type: string,
      options?: PublishMessageOptions,
    ) => {
      published.push({ topic, type, payload: options?.payload });
      return brokerFailure ? Promise.reject(brokerFailure) : Promise.resolve();
    },
  },
);

const at = (seconds: number) => new Date(Date.UTC(2026, 9, 10, 12, 0, seconds));

beforeEach(() => {
  vi.useFakeTimers();
  published.length = 0;
});

afterEach(async () => {
  brokerFailure = undefined;
  await stop();
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("recordLiveRequest", () => {
  it("publishes the request on the live topic at once", () => {
    recordLiveRequest({
      id: "log-1",
      timestamp: at(1),
      statusCode: 500,
      tester: false,
    });
    expect(published).toEqual([
      {
        topic: LIVE_REQUESTS_TOPIC,
        type: "requests",
        payload: {
          ids: ["log-1"],
          timestamp: at(1).toISOString(),
          statusCode: 500,
          tester: false,
        },
      },
    ]);
  });

  it("publishes each request of a burst once, for a paused page to count them all and no more", () => {
    for (let index = 0; index < 40; index++) {
      recordLiveRequest({
        id: `log-${index}`,
        timestamp: at(index),
        statusCode: 200,
        tester: false,
      });
    }
    vi.advanceTimersByTime(60_000);
    expect(published.map(({ payload }) => payload?.ids)).toEqual(
      Array.from({ length: 40 }, (_, index) => [`log-${index}`]),
    );
  });

  it("logs a broker outage once, apart from the capture's, and has a stop tell the rest", async () => {
    const down = new Error("connect ECONNREFUSED");
    const logged = vi.spyOn(Logging, "Error").mockReturnValue();
    ImplementInterface(
      { append: internal.append },
      { append: () => Promise.reject(down) },
    );
    answered("/lost", 200);
    answered("/lost", 200);
    await drainCaptures();
    brokerFailure = down;
    for (let index = 0; index < 40; index++) {
      recordLiveRequest({
        id: `log-${index}`,
        timestamp: at(index),
        statusCode: 200,
        tester: false,
      });
    }
    await vi.advanceTimersByTimeAsync(0);
    const captureFailed = "[dms-api] request log capture failed:";
    const feedFailed = "[dms-api] live feed publish failed:";
    expect(logged.mock.calls).toEqual([
      [captureFailed, down],
      [feedFailed, down],
    ]);

    const firstLogged = `Error first logged at ${new Date().toISOString()}`;
    logged.mockClear();
    await stop();
    expect(logged.mock.calls).toEqual([
      [captureFailed, `1 more ${firstLogged}`],
      [feedFailed, `39 more ${firstLogged}`],
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
