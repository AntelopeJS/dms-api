import { afterEach, describe, expect, it, vi } from "vitest";
import { setConfig } from "@/config";
import { getMaxLogDays, getMaxStatsDays } from "@/services/period";
import {
  bucketOf,
  bucketStarts,
  describeWindow,
  resolveWindow,
} from "@/services/window";
import { MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from "@/types";

const NOW = new Date("2026-10-07T15:00:02.000Z");
const PINNED = new Date("2026-10-07T15:00:00.000Z");

afterEach(() => {
  setConfig();
  vi.unstubAllEnvs();
});

describe("resolveWindow", () => {
  it("rolls a preset back from now, pinned to the cache step", () => {
    const window = resolveWindow({ preset: "last-24h" }, "last-7-days", NOW);
    expect(window.preset).toBe("last-24h");
    expect(window.to).toEqual(PINNED);
    expect(window.to.getTime() - window.from.getTime()).toBe(MS_PER_DAY);
    expect(window.granularity).toBe("hour");
  });

  it("reads a preset as rolling up to now, not as its calendar range", () => {
    const window = resolveWindow(
      {
        preset: "last-7-days",
        from: "2026-10-01T00:00:00.000Z",
        to: "2026-10-07T23:59:59.999Z",
      },
      "last-24h",
      NOW,
    );
    expect(window.preset).toBe("last-7-days");
    expect(window.to).toEqual(PINNED);
    expect(window.to.getTime() - window.from.getTime()).toBe(7 * MS_PER_DAY);
    expect(window.granularity).toBe("day");
  });

  it("falls back to its default preset and buckets an hour by the minute", () => {
    expect(resolveWindow({}, "last-7-days", NOW).preset).toBe("last-7-days");
    expect(
      resolveWindow({ preset: "last-hour" }, "last-7-days", NOW).granularity,
    ).toBe("minute");
  });

  it("compares to the period right before, of the same length", () => {
    const window = resolveWindow(
      { preset: "last-7-days", comparison: "previous-period" },
      "last-7-days",
      NOW,
    );
    expect(window.previous).toEqual({
      from: new Date(window.from.getTime() - 7 * MS_PER_DAY),
      to: window.from,
    });
    expect(window.comparison).toBe("previous-period");
    expect(describeWindow(window).previousAvailable).toBe(true);
  });

  it("takes a custom comparison as given", () => {
    const window = resolveWindow(
      {
        from: "2026-10-06T15:00:00.000Z",
        to: "2026-10-07T15:00:00.000Z",
        comparison: "custom",
        compareFrom: "2026-09-29T15:00:00.000Z",
        compareTo: "2026-09-30T15:00:00.000Z",
      },
      "last-7-days",
      NOW,
    );
    expect(window.preset).toBeNull();
    expect(window.comparison).toBe("custom");
    expect(window.previous?.from).toEqual(new Date("2026-09-29T15:00:00.000Z"));
  });

  it("leaves the comparison out when the selector asks for none", () => {
    const window = resolveWindow({ comparison: "none" }, "last-7-days", NOW);
    expect(window.comparison).toBe("none");
    expect(window.previous).toBeNull();
    expect(describeWindow(window).previousAvailable).toBe(false);
  });

  it("says when the period before 30 days is no longer kept", () => {
    setConfig({ statisticsLifetime: 30 * MS_PER_DAY });
    const query = { preset: "last-30-days", comparison: "previous-period" };
    const short = resolveWindow(query, "last-7-days", NOW);
    expect(short.previous).toBeNull();
    expect(describeWindow(short).previousAvailable).toBe(false);
    setConfig({ statisticsLifetime: 60 * MS_PER_DAY });
    expect(
      describeWindow(resolveWindow(query, "last-7-days", NOW))
        .previousAvailable,
    ).toBe(true);
  });

  it("puts a reversed range back in order and ignores garbage", () => {
    const reversed = resolveWindow(
      { from: NOW.toISOString(), to: "2026-10-01T00:00:00.000Z" },
      "last-7-days",
      NOW,
    );
    expect(reversed.from < reversed.to).toBe(true);
    const garbage = resolveWindow({ preset: "soon" }, "last-24h", NOW);
    expect(garbage.preset).toBe("last-24h");
  });

  it("never reaches further back than the statistics are kept", () => {
    setConfig({ statisticsLifetime: 30 * MS_PER_DAY });
    const window = resolveWindow(
      { from: "2020-01-01T00:00:00.000Z" },
      "last-7-days",
      NOW,
    );
    expect(NOW.getTime() - window.from.getTime()).toBeLessThanOrEqual(
      31 * MS_PER_DAY,
    );
  });
});

describe("the oldest statistics a window reaches", () => {
  it.each(["2026-11-05T11:00:00.000Z", "2026-04-10T11:00:00.000Z"])(
    "start with a whole day across a clock change, at %s",
    (at) => {
      vi.stubEnv("TZ", "Europe/Paris");
      setConfig({ statisticsLifetime: 60 * MS_PER_DAY });
      const query = { from: "2020-01-01T00:00:00.000Z" };
      const { from } = resolveWindow(query, "last-24h", new Date(at));
      expect([from.getHours(), from.getMinutes()]).toEqual([0, 0]);
    },
  );
});

describe("resolveWindow bounds", () => {
  const FAR = "+275760-01-01T00:00:00.000Z";

  it("ends a custom range at now, and picks its bucket size from what is left", () => {
    const window = resolveWindow(
      { from: "2026-10-06T15:00:00.000Z", to: FAR },
      "last-7-days",
      NOW,
    );
    expect(window.to).toEqual(PINNED);
    expect(window.granularity).toBe("hour");
    expect(bucketStarts(window, window.granularity)).toHaveLength(24);
  });

  it("covers nothing with a range wholly in the future", () => {
    const window = resolveWindow(
      { from: "2027-01-01T00:00:00.000Z", to: FAR },
      "last-7-days",
      NOW,
    );
    expect([window.from, window.to]).toEqual([PINNED, PINNED]);
  });

  it("covers nothing with a range wholly past the retention", () => {
    const window = resolveWindow(
      { from: "2019-01-01T00:00:00.000Z", to: "2020-01-01T00:00:00.000Z" },
      "last-7-days",
      NOW,
    );
    expect(window.to).toEqual(window.from);
  });

  it("holds a custom comparison to the length of the window it is drawn over", () => {
    const window = resolveWindow(
      {
        preset: "last-hour",
        comparison: "custom",
        compareFrom: "2026-09-20T15:00:00.000Z",
        compareTo: "2026-10-07T14:00:00.000Z",
      },
      "last-24h",
      NOW,
    );
    expect(window.granularity).toBe("minute");
    expect(window.previous).toEqual({
      from: new Date("2026-09-20T15:00:00.000Z"),
      to: new Date("2026-09-20T16:00:00.000Z"),
    });
  });

  it("ends a custom comparison at now, and keeps one shorter than the window", () => {
    const compare = (compareFrom: string, compareTo: string) =>
      resolveWindow(
        { preset: "last-24h", comparison: "custom", compareFrom, compareTo },
        "last-24h",
        NOW,
      ).previous;
    expect(compare("2026-10-07T12:00:00.000Z", FAR)?.to).toEqual(PINNED);
    expect(
      compare("2026-10-01T00:00:00.000Z", "2026-10-01T02:00:00.000Z")?.to,
    ).toEqual(new Date("2026-10-01T02:00:00.000Z"));
  });
});

describe("retention bounds", () => {
  it("reads the configured statistics and request-log retention in whole days", () => {
    setConfig({
      statisticsLifetime: 60 * MS_PER_DAY,
      requestLogRetention: 14 * MS_PER_DAY,
    });
    expect(getMaxStatsDays()).toBe(60);
    expect(getMaxLogDays()).toBe(14);
    setConfig({
      statisticsLifetime: 30 * MS_PER_DAY,
      requestLogRetention: MS_PER_DAY,
    });
    expect(getMaxStatsDays()).toBe(30);
    expect(getMaxLogDays()).toBe(1);
  });
});

describe("describeWindow", () => {
  it("reports previousAvailable in step with whether a previous range is kept", () => {
    const none = describeWindow(
      resolveWindow({ comparison: "none" }, "last-7-days", NOW),
    );
    expect(none.previous).toBeNull();
    expect(none.previousAvailable).toBe(false);

    const compared = describeWindow(
      resolveWindow(
        { preset: "last-7-days", comparison: "previous-period" },
        "last-7-days",
        NOW,
      ),
    );
    expect(compared.previous).not.toBeNull();
    expect(compared.previousAvailable).toBe(true);

    setConfig({ statisticsLifetime: 30 * MS_PER_DAY });
    const beyond = describeWindow(
      resolveWindow(
        { preset: "last-30-days", comparison: "previous-period" },
        "last-7-days",
        NOW,
      ),
    );
    expect(beyond.previous).toBeNull();
    expect(beyond.previousAvailable).toBe(false);

    setConfig({ statisticsLifetime: 60 * MS_PER_DAY });
    const kept = describeWindow(
      resolveWindow(
        { preset: "last-30-days", comparison: "previous-period" },
        "last-7-days",
        NOW,
      ),
    );
    expect(kept.previous).not.toBeNull();
    expect(kept.previousAvailable).toBe(true);
  });
});

describe("resolveWindow comparisons", () => {
  it("compares with nothing when the query names no comparison it offers", () => {
    for (const comparison of [undefined, "soon", "previous-year", "custom"]) {
      const window = resolveWindow(
        { preset: "last-24h", comparison },
        "last-24h",
        NOW,
      );
      expect(window.comparison).toBe("none");
      expect(window.previous).toBeNull();
    }
  });
});

describe("buckets", () => {
  it("covers [from, to) with one start per hour, none at `to`", () => {
    const aligned = bucketStarts(
      { from: new Date(PINNED.getTime() - 3 * MS_PER_HOUR), to: PINNED },
      "hour",
    );
    expect(aligned).toHaveLength(3);
    expect(aligned[1] - aligned[0]).toBe(MS_PER_HOUR);
    const offset = bucketStarts(
      {
        from: new Date(PINNED.getTime() - 3 * MS_PER_HOUR - 30 * MS_PER_MINUTE),
        to: PINNED,
      },
      "hour",
    );
    expect(offset).toHaveLength(4);
  });

  it("does not start a day bucket at the end of a day window", () => {
    const midnight = new Date(2026, 9, 7);
    const starts = bucketStarts(
      { from: new Date(2026, 9, 4), to: midnight },
      "day",
    );
    expect(starts).toHaveLength(3);
    expect(starts).not.toContain(midnight.getTime());
  });

  it.each([
    ["Africa/Cairo", "2026-04-28T12:00:00.000Z"],
    ["America/Santiago", "2026-09-10T15:00:00.000Z"],
    ["Europe/Paris", "2026-04-02T12:00:00.000Z"],
  ])(
    "starts every day of a week as the calls of that day do, across the clock change of %s",
    (zone, now) => {
      vi.stubEnv("TZ", zone);
      const week = resolveWindow(
        { preset: "last-7-days" },
        "last-24h",
        new Date(now),
      );
      const starts = bucketStarts(week, "day");
      const noons = starts.map((_, day) =>
        new Date(week.from).setHours(12 + 24 * day, 0, 0, 0),
      );
      expect(starts).toEqual(noons.map((noon) => bucketOf(noon, "day")));
    },
  );

  it("starts at the second 02:00 of the night the clock goes back", () => {
    vi.stubEnv("TZ", "Europe/Brussels");
    const second = Date.parse("2026-10-25T01:00:00.000Z");
    const range = {
      from: new Date(second + 30 * MS_PER_MINUTE),
      to: new Date(second + 3.5 * MS_PER_HOUR),
    };
    expect(bucketStarts(range, "hour")).toEqual(
      [0, 1, 2, 3].map((hour) => second + hour * MS_PER_HOUR),
    );
  });

  it("files a timestamp under the start of its bucket", () => {
    expect(bucketOf(PINNED.getTime() + 25 * MS_PER_MINUTE, "hour")).toBe(
      bucketOf(PINNED.getTime(), "hour"),
    );
    expect(bucketOf(PINNED.getTime() + 59_000, "minute")).toBe(
      PINNED.getTime(),
    );
  });
});
