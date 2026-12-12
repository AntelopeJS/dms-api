import { expect } from "vitest";
import { test } from "./helpers/dms";

/**
 * What happens to a deleted user's data, table by table: `erased` on
 * `Hook.USER_DELETED`, or `none` when the table never names a user.
 */
const USER_DATA = {
  erased: ["request_log"],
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
