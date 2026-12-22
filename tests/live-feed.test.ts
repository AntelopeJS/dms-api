import { ImplementInterface } from "@antelopejs/interface-core";
import {
  PublishMessage,
  type PublishMessageOptions,
} from "@antelopejs/interface-dms/realtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordLiveRequest } from "@/services/live-feed";
import { LIVE_REQUESTS_TOPIC } from "@/types";

const published: Array<{
  topic: string;
  type: string;
  payload: PublishMessageOptions["payload"];
}> = [];

ImplementInterface(
  { PublishMessage },
  {
    PublishMessage: (
      topic: string,
      type: string,
      options?: PublishMessageOptions,
    ) => {
      published.push({ topic, type, payload: options?.payload });
      return Promise.resolve();
    },
  },
);

const at = (seconds: number) => new Date(Date.UTC(2026, 9, 10, 12, 0, seconds));

beforeEach(() => {
  vi.useFakeTimers();
  published.length = 0;
});

afterEach(() => {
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

  it("publishes one message per request of a burst, for a paused page to count them all", () => {
    for (let index = 0; index < 40; index++) {
      recordLiveRequest({
        id: `log-${index}`,
        timestamp: at(index),
        statusCode: 200,
        tester: false,
      });
    }
    expect(published).toHaveLength(40);
  });

  it("tells the last request of a burst again once the store returns it, under its id", () => {
    for (const id of ["log-1", "log-2"]) {
      recordLiveRequest({
        id,
        timestamp: at(1),
        statusCode: 200,
        tester: false,
      });
    }
    vi.advanceTimersByTime(60_000);
    expect(published.map(({ payload }) => payload)).toMatchObject([
      { ids: ["log-1"] },
      { ids: ["log-2"] },
      { ids: ["log-2"] },
    ]);
  });
});
