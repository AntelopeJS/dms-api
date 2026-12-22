import { expect } from "vitest";
import { z } from "zod";
import { test } from "./helpers/dms";
import { readDocuments, seedLogs, seedMemberErasure } from "./helpers/seed";

/**
 * What happens to a deleted user's data, table by table: `erased` on
 * `Hook.USER_DELETED`, or `none` when the table never names a user.
 */
const USER_DATA = {
  erased: ["request_log", "member_erasures"],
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

test("a start finishes the erasure of a deleted member that a stop cut", async ({
  dms,
}) => {
  const member = { userId: "gone-42", email: "gone-42@example.test" };
  await dms.stop();
  await seedLogs(dms, { count: 1, requestBody: `{"id":"${member.userId}"}` });
  await seedMemberErasure(dms, member);
  await dms.backend.start();

  const naming = async () => {
    const tables = ["dms-api__request_log", "dms-api__member_erasures"];
    const rows = await Promise.all(
      tables.map((table) => readDocuments(dms, table, z.looseObject({}))),
    );
    return rows.flat().filter((row) => JSON.stringify(row).includes("gone-42"));
  };
  await expect.poll(naming, { timeout: 15_000 }).toEqual([]);
});
