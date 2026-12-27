import { describe, expect, it } from "vitest";
import { setConfig } from "@/config";
import { pickHeaders } from "@/services/request-log/util";
import { sourceUserOf } from "@/db";
import {
  issueSourceToken,
  issueTesterSourceToken,
  requestMark,
  TESTER_SOURCE_TOKEN_TTL_MS,
} from "@/services/tester-source";

const NOW = new Date("2026-10-11T12:00:00Z");
const HEADER = "x-antelopejs-api-source";
const OWNER = "user-1";

function markOf(value: string, at = NOW) {
  return requestMark({ [HEADER]: value }, at);
}

describe("Tester source token", () => {
  it("marks a call carrying a token the server issued, with a digest of who asked for it", () => {
    const token = issueTesterSourceToken(OWNER, NOW);
    expect(token.header).toBe(HEADER);
    expect(markOf(token.value)).toEqual({
      source: "tester",
      sourceUser: sourceUserOf(OWNER),
    });
    expect(token.value).not.toContain(OWNER);
  });

  it("does not let a client declare itself the Tester", () => {
    expect(markOf("tester")).toBeUndefined();
    expect(requestMark({ "x-dms-api-source": "tester" }, NOW)).toBeUndefined();
    expect(requestMark({}, NOW)).toBeUndefined();
  });

  it("refuses a forged or tampered token", () => {
    const { value } = issueTesterSourceToken(OWNER, NOW);
    const [prefix, expiry, user, signature] = value.split(".");
    const later = String(Number(expiry) + 1000);
    for (const forged of [
      `${prefix}.${later}.${user}.${signature}`,
      `${prefix}.${expiry}.${sourceUserOf("user-2")}.${signature}`,
      `${prefix}.${expiry}.${user}.AAAA`,
      `${prefix}.${expiry}.${user}`,
    ]) {
      expect(markOf(forged), forged).toBeUndefined();
    }
  });

  it("refuses an expired token", () => {
    const { value } = issueTesterSourceToken(OWNER, NOW);
    const expired = new Date(NOW.getTime() + TESTER_SOURCE_TOKEN_TTL_MS + 1);
    expect(markOf(value, expired)).toBeUndefined();
  });

  it("accepts a token from an instance whose clock is slightly ahead", () => {
    const { value } = issueTesterSourceToken(OWNER, NOW);
    const behind = new Date(NOW.getTime() - 50);
    expect(markOf(value, behind)?.source).toBe("tester");
    const farBehind = new Date(NOW.getTime() - 3_600_000);
    expect(markOf(value, farBehind)).toBeUndefined();
  });

  it("refuses a token signed with another key", () => {
    setConfig({ testerSourceSecret: "one" });
    const { value } = issueTesterSourceToken(OWNER, NOW);
    setConfig({ testerSourceSecret: "two" });
    expect(markOf(value)).toBeUndefined();
    setConfig({ testerSourceSecret: "one" });
    expect(markOf(value)?.source).toBe("tester");
    setConfig();
  });

  it("marks a procedure's call as the automation's, never as the Tester's", () => {
    const { value } = issueSourceToken({ source: "automation" }, NOW);
    expect(markOf(value)).toEqual({ source: "automation" });
    const [, ...rest] = value.split(".");
    expect(markOf(["tester", ...rest].join("."))).toBeUndefined();
    expect(markOf(["admin", ...rest].join("."))).toBeUndefined();
  });

  it("is never stored with the captured headers", () => {
    const dropped: string[] = [];
    const { value } = issueTesterSourceToken(OWNER, NOW);
    expect(
      pickHeaders(
        { [HEADER]: value, accept: "*/*" },
        [HEADER, "accept"],
        dropped,
      ),
    ).toEqual({ accept: "*/*" });
    expect(dropped).toEqual([HEADER]);
  });
});
