import { HTTPResult } from "@antelopejs/interface-api";
import { describe, expect, it } from "vitest";
import { extractStatusCode } from "@/services/request-log/util";

describe("extractStatusCode", () => {
  it("reads the status of an HTTPResult and an HTTPResult-like value", () => {
    expect(extractStatusCode(new HTTPResult(413))).toBe(413);
    expect(extractStatusCode(new HTTPResult())).toBe(200);
    expect(extractStatusCode({ getStatus: () => 404 })).toBe(404);
  });

  it("answers 200 for a plain Error or a getStatus that throws or returns non-number", () => {
    expect(extractStatusCode(new Error("stream closed"))).toBe(200);
    expect(
      extractStatusCode({
        getStatus: () => {
          throw new Error("no status");
        },
      }),
    ).toBe(200);
    expect(extractStatusCode({ getStatus: () => "404" })).toBe(200);
  });

  it("answers 200 for a value without getStatus", () => {
    expect(extractStatusCode({})).toBe(200);
    expect(extractStatusCode(undefined)).toBe(200);
    expect(extractStatusCode("404")).toBe(200);
  });
});
