import { describe, expect } from "vitest";
import { z } from "zod";
import { HEALTH, healthSchema, WITH_NODES } from "./helpers/automation";
import { type Dms, test } from "./helpers/dms";
import {
  readDocuments,
  seedStatistics,
  statisticsCopied,
} from "./helpers/seed";

const ROUTE = { method: "GET", uri: "/fx/ok" };
const SETTLE_TIMEOUT_MS = 15_000;
const SECOND_COPY_MS = 5_000;

const oldRowSchema = z.object({}).loose();

/** The calls of today and those of every day, once today has `today` of them, for 15 seconds at most. */
async function callsOf(dms: Dms, today: number): Promise<number[]> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  for (;;) {
    const answer = await dms.runAction(HEALTH, {});
    const { callsToday, statusBreakdown } = healthSchema.parse(answer.body);
    if (callsToday === today || Date.now() > deadline) {
      return [callsToday, statusBreakdown.total];
    }
    await new Promise((done) => setTimeout(done, 300));
  }
}

/**
 * Upgrades a backend whose day starts `zoneHours` before the one of UTC, on a
 * day the version before had already counted calls on.
 */
async function assertAnUpgradeCountsEachCallOnce(
  dms: Dms,
  zoneHours: number,
): Promise<void> {
  await dms.stop();
  await seedStatistics(dms, { ...ROUTE, zoneHours, daysAgo: 1, requests: 3 });
  await seedStatistics(dms, { ...ROUTE, zoneHours, daysAgo: 0, requests: 5 });
  const oldTable = () =>
    readDocuments(dms, "dms-api__routes_statistics", oldRowSchema);
  const seeded = await oldTable();
  const from = dms.backend.logSize();
  const TZ = `Etc/GMT${zoneHours > 0 ? "-" : "+"}${Math.abs(zoneHours)}`;
  await dms.withEnv({ ...WITH_NODES, TZ }, async () => {
    const copied = await statisticsCopied(dms, from);
    await dms.traffic([{ path: "/fx/ok", count: 2 }]);
    const upgraded = await callsOf(dms, 7);
    const again = dms.backend.logSize();
    await dms.restart();
    await new Promise((done) => setTimeout(done, SECOND_COPY_MS));
    const restarted = await callsOf(dms, 7);
    const secondLog = dms.backend.logSince(again);

    expect.soft(copied, "the first start copies both days").toBe(2);
    expect
      .soft(upgraded, "today holds the old calls and the new ones")
      .toEqual([7, 10]);
    expect
      .soft(restarted, "a second start counts nothing twice")
      .toEqual([7, 10]);
    expect
      .soft(secondLog, "a second start copies nothing")
      .not.toMatch(/of route statistics|statistics copy failed/);
  });
  await dms.restart();
  expect
    .soft(await oldTable(), "nothing writes to the old table")
    .toEqual(seeded);
}

describe("the statistics of the version before the event store", () => {
  test("count-once-on-the-day-of-the-upgrade-west-of-utc", ({ dms }) =>
    assertAnUpgradeCountsEachCallOnce(dms, -8));
  test("count-once-on-the-day-of-the-upgrade-east-of-utc", ({ dms }) =>
    assertAnUpgradeCountsEachCallOnce(dms, 9));
});
