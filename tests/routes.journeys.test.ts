import { describe, expect } from "vitest";
import { z } from "zod";
import { test } from "./helpers/dms";
import { type Json, jsonSchema, resultsOf } from "./helpers/json";
import { requestLogBytes, seedLogs } from "./helpers/seed";

const REF = "POST /fx/orders/:shop/lines";
const URI = "/fx/orders/:shop/lines";
const DETAIL = `/routes/detail?route=${encodeURIComponent(REF)}`;
const TESTER_SETTLE_MS = 16_000;
const BODY_BYTES = 60_000;

const contractSchema = z.object({
  contract: z.object({
    total: z.number(),
    bodyFields: z.array(z.object({ name: z.string(), required: z.boolean() })),
    statuses: z.array(z.object({ status: z.number(), count: z.number() })),
    queryParams: jsonSchema,
    exampleBody: jsonSchema.optional(),
  }),
});

const carriedSchema = z.object({
  contract: z.object({
    total: z.number(),
    queryParams: jsonSchema,
    examplePath: jsonSchema,
    exampleQuery: jsonSchema,
    exampleResponse: z.object({ status: z.number(), truncated: z.boolean() }),
  }),
  parameters: z.array(
    z.object({ name: z.string(), in: z.string(), example: jsonSchema }),
  ),
});
const lastCallSchema = z.object({ lastCallAt: z.string() });
const firstRunSchema = z.object({ firstRun: z.boolean() });

const sourceSchema = z.object({ source: z.string().nullable() });
const tokenSchema = z.object({ value: z.string() });

/** The contract's totals, body fields, statuses and examples, in a fixed order. */
function summarize(body: Json) {
  const { contract } = contractSchema.parse(body);
  return {
    total: contract.total,
    fields: contract.bodyFields
      .map((field) => [field.name, field.required])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    statuses: contract.statuses.map((entry) => [entry.status, entry.count]),
    query: contract.queryParams,
    example: contract.exampleBody,
  };
}

function seeded(daysAgo: number, sku: string, flag: string, shop: string) {
  return {
    daysAgo,
    count: 1,
    method: "POST",
    uri: URI,
    statusCode: 201,
    requestBody: JSON.stringify({ sku, [flag]: true }),
    responseBody: JSON.stringify({ shop }),
  };
}

describe("routes", () => {
  test("the-contract-reads-seven-days-of-real-calls-and-never-the-testers", async ({
    dms,
  }) => {
    await seedLogs(dms, seeded(8, "OLD", "legacy", "old"));
    await seedLogs(dms, seeded(6, "R6", "recent", "recent"));
    await dms.raw({
      method: "POST",
      path: "/fx/orders/shop1/lines?limit=5",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sku: "A1", quantity: 2 }),
    });
    const before = await dms.settled(
      DETAIL,
      (body) => contractSchema.safeParse(body).data?.contract.total === 2,
    );
    const token = tokenSchema.parse((await dms.mon("/tester/source")).body);
    await dms.raw({
      method: "POST",
      path: "/fx/orders/shop9/lines?viaTester=1",
      headers: {
        "content-type": "application/json",
        "x-antelopejs-api-source": token.value,
      },
      body: JSON.stringify({ sku: "T9", quantity: 9, viaTester: true }),
    });
    await dms.settled("/logs?limit=50", (body) =>
      resultsOf(body, sourceSchema).some((row) => row.source === "tester"),
    );
    await new Promise((done) => setTimeout(done, TESTER_SETTLE_MS));
    const after = await dms.mon(DETAIL);

    const seen = summarize(before.body);
    expect.soft(seen.total, "only the calls of the last 7 days count").toBe(2);
    expect
      .soft(
        seen.fields,
        "the 6 day old call's field is documented, the 8 day old one's is not, and a field missing from a call is not required",
      )
      .toEqual([
        ["quantity", false],
        ["recent", false],
        ["sku", true],
      ]);
    expect.soft(seen.statuses, "the statuses seen").toEqual([[201, 2]]);

    const later = summarize(after.body);
    expect
      .soft(later, "the contract is the same after a Tester call")
      .toEqual(seen);
    expect
      .soft(
        later.fields.map((entry) => entry[0]).includes("viaTester"),
        "the Tester's field is not documented",
      )
      .toBe(false);
    expect
      .soft(later.query, "the Tester's query parameter is not documented")
      .toEqual(["limit"]);
  });
});

describe("the recent calls a contract is read from", () => {
  test("the-contract-shows-what-each-recent-call-carried", async ({ dms }) => {
    const call = { method: "POST", uri: URI, count: 1 };
    await seedLogs(dms, {
      ...call,
      daysAgo: 3,
      statusCode: 201,
      query: null,
      requestHeaders: { "x-tenant": "acme" },
    });
    await seedLogs(dms, {
      ...call,
      daysAgo: 2,
      statusCode: 422,
      query: { refused: "1" },
    });
    await seedLogs(dms, {
      ...call,
      daysAgo: 2,
      statusCode: 302,
      query: { redirected: "1" },
    });
    await seedLogs(dms, {
      ...call,
      daysAgo: 1,
      statusCode: 201,
      source: "automation",
      query: { automated: "1" },
    });
    await dms.raw({
      method: "POST",
      path: "/fx/orders/shop1/lines?filter.name=ann&tag=a&tag=b",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sku: "A1", quantity: 2 }),
    });
    const detail = await dms.settled(
      DETAIL,
      (body) => carriedSchema.safeParse(body).data?.contract.total === 4,
    );

    const { contract, parameters } = carriedSchema.parse(detail.body);
    expect
      .soft(
        contract.queryParams,
        "the names of refused and redirected calls too, a dotted one whole",
      )
      .toEqual(["filter.name", "redirected", "refused", "tag"]);
    expect.soft(contract.examplePath).toEqual({ shop: "shop1" });
    expect
      .soft(contract.exampleQuery)
      .toEqual({ "filter.name": "ann", tag: ["a", "b"] });
    expect
      .soft(contract.exampleResponse)
      .toEqual({ status: 201, truncated: false });
    expect
      .soft(
        parameters.find((parameter) => parameter.in === "header"),
        "the declared header's value comes from the older call that had it",
      )
      .toMatchObject({ name: "x-tenant", example: "acme" });
  });

  test("the-contract-names-no-parameter-older-than-the-200-latest-calls", async ({
    dms,
  }) => {
    const call = { method: "POST", uri: URI };
    await seedLogs(dms, {
      ...call,
      daysAgo: 3,
      count: 1,
      statusCode: 422,
      query: { older: "1" },
    });
    await seedLogs(dms, {
      ...call,
      daysAgo: 2,
      count: 1,
      statusCode: 422,
      query: { recent: "1" },
    });
    await seedLogs(dms, { ...call, daysAgo: 1, count: 199, statusCode: 201 });
    const { contract } = contractSchema.parse((await dms.mon(DETAIL)).body);
    expect.soft(contract.total).toBe(201);
    expect.soft(contract.queryParams).toEqual(["recent"]);
  });
});

describe("the bodies the console reads", () => {
  test("the-console-reads-no-body-it-does-not-show", async ({ dms }) => {
    const responseBody = JSON.stringify({ text: "x".repeat(BODY_BYTES) });
    const call = { count: 2, responseBody };
    await dms.signIn("admin");
    await seedLogs(dms, { ...call, minutesAgo: 0, source: "tester" });
    await seedLogs(dms, { ...call, daysAgo: 20, uri: "/fx/who" });
    await seedLogs(dms, {
      ...call,
      daysAgo: 2,
      uri: "/fx/missing",
      statusCode: 404,
    });
    const detailOf = async (uri: string) => {
      const route = encodeURIComponent(`GET ${uri}`);
      const answer = await dms.mon(`/routes/detail?route=${route}`);
      expect.soft(lastCallSchema.safeParse(answer.body).success).toBe(true);
    };

    expect
      .soft(
        await requestLogBytes(dms, async () => {
          const answer = await dms.mon("/overview/health");
          expect.soft(firstRunSchema.parse(answer.body).firstRun).toBe(false);
        }),
        "whether a request was ever logged",
      )
      .toBeLessThan(BODY_BYTES);
    expect
      .soft(
        await requestLogBytes(dms, () => detailOf("/fx/who")),
        "the date of a route's last call",
      )
      .toBeLessThan(BODY_BYTES);
    expect
      .soft(
        await requestLogBytes(dms, () => detailOf("/fx/missing")),
        "the query names of a route's refused calls",
      )
      .toBeLessThan(BODY_BYTES);
  });
});
