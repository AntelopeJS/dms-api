import { describe, expect, it } from "vitest";
import {
  redactText,
  redactSearchParams,
  redactValue,
} from "@/services/request-log/redaction";

/** A link to `/cb?token=s3cr3t` in the `next` of a link, `links` times over. */
function nested(links: number): string {
  let link = "/cb?token=s3cr3t";
  for (let count = 0; count < links; count++) {
    link = `/login?next=${encodeURIComponent(link)}`;
  }
  return link;
}

describe("a link inside a link", () => {
  it.each([
    [
      "https://app.example/login?next=%2Fcb%3Ftoken%3Ds3cr3t&page=2",
      "https://app.example/login?next=%2Fcb%3Ftoken%3D[REDACTED]&page=2",
    ],
    [
      "/login?next=/cb?token=s3%26cr3t&page=2",
      "/login?next=/cb?token=[REDACTED]&page=2",
    ],
    [
      "/login?next=%2Fcb%3Ftoken%3Ds3%2526cr3t%26a%3D1",
      "/login?next=%2Fcb%3Ftoken%3D[REDACTED]%26a%3D1",
    ],
    [
      "/login?next=%2Fcb%3Fpage%3D2%23id_token%3Ds3%20cr3t",
      "/login?next=%2Fcb%3Fpage%3D2%23id_token%3D[REDACTED]",
    ],
    [
      "/login?next=%2Fcb%3Ftoken%3Ds3cr3t?page=2",
      "/login?next=%2Fcb%3Ftoken%3D[REDACTED]?page=2",
    ],
    [
      "/login?next=%252Fcb%253Ftoken%253Ds3cr3t",
      "/login?next=%252Fcb%253Ftoken%253D[REDACTED]",
    ],
    [
      "/login?next=%FF%2Fcb%%3Ftoken%3Ds3cr3t",
      "/login?next=%EF%BF%BD%2Fcb%25%3Ftoken%3D[REDACTED]",
    ],
    [
      "/login?memo=paid%204111%201111%201111%201111",
      "/login?memo=paid%20[REDACTED]",
    ],
  ])("loses its secrets in a header: %s", (link, stored) => {
    expect(redactText(link)).toBe(stored);
  });

  it("loses them in a query, a form, a path value and a field of a body, and counts them", () => {
    const query = redactSearchParams(
      new URLSearchParams([["next", nested(1)]]),
    );
    expect(query.redacted).toBe(1);
    expect(query.value.get("next")).toBe(
      "/login?next=%2Fcb%3Ftoken%3D[REDACTED]",
    );
    expect(
      redactValue({ next: nested(0), note: `see ${nested(1)} today` }),
    ).toEqual({
      value: {
        next: "/cb?token=[REDACTED]",
        note: "see /login?next=%2Fcb%3Ftoken%3D[REDACTED] today",
      },
      redacted: 2,
    });
  });

  it.each([
    "/login?next=%2Fcb%3Fpage%3D2%26q%3Da%2Bb+c%2520d&share=100%&at=10%3A30",
    "/login?token_hint&next=%2Fcb%3Ftokens&a==b&?",
    "Is it Tom & Jerry? a=b, token=c",
    "text/html;q=0.9, */*;q=0.8",
  ])("stays as it was sent without a secret: %s", (text) => {
    expect(redactText(text)).toBe(text);
    expect(redactValue(text)).toEqual({ value: text, redacted: 0 });
  });

  it("keeps the links around a secret four links deep, and replaces a deeper one whole", () => {
    expect(redactText(nested(4))).toBe(
      nested(4).replace("s3cr3t", "[REDACTED]"),
    );
    for (const links of [5, 9]) {
      const stored = redactText(nested(links));
      expect(stored).toMatch(/^\/login\?next=.*\[REDACTED\]$/);
      expect(stored).not.toContain("s3cr3t");
    }
  });
});

describe("a link", () => {
  it("loses its secrets in a field that holds the whole link encoded, and in a text around it", () => {
    const encoded = encodeURIComponent(`https://app.example${nested(1)}`);
    const masked = encoded.replace("s3cr3t", "[REDACTED]");
    expect(
      redactValue({
        next: encoded,
        note: `open ${encoded}, then 100% of a%20b`,
      }),
    ).toEqual({
      value: { next: masked, note: `open ${masked} then 100% of a%20b` },
      redacted: 2,
    });
  });

  it.each([
    [
      "https://ann:s3cr3t@api.example/x",
      "https://ann:[REDACTED]@api.example/x",
    ],
    [
      "mongodb://ann:s3@cr:3t@db:27017,db2:27017/app",
      "mongodb://ann:[REDACTED]@db:27017,db2:27017/app",
    ],
    [
      "/go?to=https%3A%2F%2Fann%3As3cr3t%40api.example",
      "/go?to=https%3A%2F%2Fann%3A[REDACTED]%40api.example",
    ],
    ["https://api.example:8080/@ann", "https://api.example:8080/@ann"],
    [
      "/go?to=http://localhost:3000&mail=ann@api.example",
      "/go?to=http://localhost:3000&mail=ann@api.example",
    ],
  ])("loses its password: %s", (link, stored) => {
    expect(redactText(link)).toBe(stored);
  });

  it.each([
    ["https://ghp_abc@github.com/x", "https://[REDACTED]@github.com/x"],
    [
      "git+HTTP://ghp_abc@api.example:8080/a:b@c",
      "git+HTTP://[REDACTED]@api.example:8080/a:b@c",
    ],
    [
      "https://ghp_abc:x-oauth-basic@github.com",
      "https://[REDACTED]@github.com",
    ],
    ["https://sk_abc:@api.example", "https://[REDACTED]@api.example"],
    [
      "/go?to=https%3A%2F%2Fghp_abc%40github.com%2Fx",
      "/go?to=https%3A%2F%2F[REDACTED]%40github.com%2Fx",
    ],
    [
      "open https%3A%2F%2Fghp_abc%40github.com now",
      "open https%3A%2F%2F[REDACTED]%40github.com now",
    ],
    ["ssh://git@github.com/x", "ssh://git@github.com/x"],
    ["git://git@github.com/x", "git://git@github.com/x"],
    ["git@github.com:x/y.git", "git@github.com:x/y.git"],
    [
      "https://www.npmjs.com/package/@vue/core",
      "https://www.npmjs.com/package/@vue/core",
    ],
    [
      "/go?to=http://localhost&mail=ann@api.example",
      "/go?to=http://localhost&mail=ann@api.example",
    ],
    ["http://localhost,ann@api.example", "http://localhost,ann@api.example"],
  ])("loses a user name alone when it is an http link: %s", (link, stored) => {
    expect(redactText(link)).toBe(stored);
  });

  it.each([
    ["links that are not encoded", "?a=".repeat(300_000)],
    [
      "a value encoded again and again",
      `?a=%${"25".repeat(450_000)}3Ftoken=s3cr3t`,
    ],
    ["parameters encoded twice", `?a=${"%26a%3D%2541".repeat(75_000)}`],
    ["marks without a parameter", `?a=${"?".repeat(900_000)}`],
    ["encoded words", "%41 ".repeat(225_000)],
    ["links without a password", "://a:b".repeat(150_000)],
    ["http links without a user", "http://ab".repeat(100_000)],
    ["the start of a scheme", "http".repeat(225_000)],
  ])("reads 900,000 characters of %s in a bounded time", (_, link) => {
    const started = process.cpuUsage();
    expect(redactText(link)).not.toContain("s3cr3t");
    const { user, system } = process.cpuUsage(started);
    expect((user + system) / 1000).toBeLessThan(2_000);
  });
});
