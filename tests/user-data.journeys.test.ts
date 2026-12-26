import { expect } from "vitest";
import { z } from "zod";
import { test } from "./helpers/dms";
import { readDocuments, seedLogs, seedMemberErasure } from "./helpers/seed";

/**
 * What happens to a deleted user's data, table by table: `erased` on
 * `Hook.USER_DELETED`, `recorded` when the table names the user until the last
 * logs are searched again 30 seconds later, or `none` when it never does.
 */
const USER_DATA = {
  erased: ["request_log"],
  recorded: ["member_erasures"],
  none: ["api_settings", "routes", "routes_statistics", "route_watch"],
};

test("no request log names a user once they are deleted, and no other table ever names one", async ({
  dms,
}) => {
  const answer = await dms.api("POST", "/fixture-api/user-data-contract", {
    body: USER_DATA,
    as: "anon",
  });

  expect(answer).toEqual({ status: 200, body: { failure: null } });
});

test("a start finishes the erasure of a deleted member that a stop cut, and keeps the logs of a new account with their email", async ({
  dms,
}) => {
  const byId = '{"id":"user-42"}';
  const byEmail = '{"email":"gone@example.test"}';
  await dms.stop();
  await seedLogs(dms, { count: 1, minutesAgo: 120, requestBody: byEmail });
  await seedLogs(dms, { count: 1, minutesAgo: 10, requestBody: byEmail });
  await seedLogs(dms, { count: 1, minutesAgo: 9, requestBody: byId });
  await seedMemberErasure(dms, {
    userId: "user-42",
    email: "gone@example.test",
    deletedAt: new Date(Date.now() - 60 * 60_000),
  });
  await dms.backend.start();

  const bodies = async () => {
    const logs = await readDocuments(
      dms,
      "dms-api__request_log",
      z.object({ timestamp: z.date(), requestBody: z.string().nullish() }),
      { userAgent: { $in: ["seed", ""] } },
    );
    return logs
      .toSorted((a, b) => +a.timestamp - +b.timestamp)
      .map((log) => log.requestBody);
  };
  await expect.poll(bodies, { timeout: 15_000 }).toEqual(["", byEmail, ""]);
});
