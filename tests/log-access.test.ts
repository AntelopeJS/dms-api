import { describe, expect, it } from "vitest";
import { canReadLog } from "@/services/request-log/access";

const SCOPE = new Set(["GET:/api/orders"]);
const inScope = { method: "GET" as const, uri: "/api/orders" };
const outOfScope = { method: "GET" as const, uri: "/admin/users" };
const unmatched = { method: "GET" as const, uri: "/nope" };
const READER = "digest-1";
const testerCall = {
  ...outOfScope,
  source: "tester" as const,
  sourceUser: READER,
};

describe("canReadLog", () => {
  it("opens every request on the request logs page", () => {
    expect(canReadLog("logs", unmatched, false, SCOPE, READER)).toBe(true);
    expect(canReadLog("logs", outOfScope, true, SCOPE, READER)).toBe(true);
  });

  it("opens only the scope's requests from the Overview", () => {
    expect(canReadLog("overview", inScope, true, SCOPE, READER)).toBe(true);
    expect(canReadLog("overview", outOfScope, true, SCOPE, READER)).toBe(false);
    expect(canReadLog("overview", unmatched, false, null, READER)).toBe(true);
  });

  it("opens only a route's requests of the scope from the Routes page", () => {
    expect(canReadLog("routes", inScope, true, SCOPE, READER)).toBe(true);
    expect(canReadLog("routes", outOfScope, true, SCOPE, READER)).toBe(false);
    expect(canReadLog("routes", unmatched, false, null, READER)).toBe(false);
  });

  it("opens the calls of the reader's own Tester, and what the Routes page lists", () => {
    expect(canReadLog("tester", testerCall, true, SCOPE, READER)).toBe(true);
    expect(canReadLog("tester", testerCall, true, SCOPE, "digest-2")).toBe(
      false,
    );
    const unnamed = { ...outOfScope, source: "tester" as const };
    expect(canReadLog("tester", unnamed, true, SCOPE, READER)).toBe(false);
    expect(canReadLog("tester", inScope, true, SCOPE, READER)).toBe(true);
    expect(canReadLog("tester", outOfScope, true, SCOPE, READER)).toBe(false);
    expect(canReadLog("tester", unmatched, false, null, READER)).toBe(false);
  });
});
