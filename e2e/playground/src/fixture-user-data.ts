import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { Controller, HTTPResult, JSONBody, Post } from "@antelopejs/interface-api";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { DatumStaticMetadata, getMetadata, type Table } from "@antelopejs/interface-database-decorators";
import { assertUserDataContract, type UserDataSubject } from "@antelopejs/interface-dms/user-data-contract";
import { z } from "zod";
import { StoredRequestLog } from "./fixture-event-store";

const CAPTURE_TIMEOUT_MS = 15_000;
const CAPTURE_POLL_MS = 200;

const policySchema = z.object({
  erased: z.array(z.string()),
  recorded: z.array(z.string()),
  none: z.array(z.string()),
});

/** The build of dms-api this playground runs, from the checkout's real folder as `antelope.config.ts` names it. */
const DMS_API_TABLES = resolve(realpathSync(resolve(__dirname, "../../..")), "dist/db/tables");

function isRegisteredTable(value: unknown): value is typeof Table {
  return typeof value === "function" && Reflect.hasOwnMetadata(DatumStaticMetadata.key, value);
}

/**
 * The tables dms-api keeps data in, by name: the classes it registers, which its build already loaded, and the table of
 * its event stream.
 */
async function moduleTables(): Promise<Map<string, typeof Table>> {
  const exported = z.looseObject({}).parse(await import(DMS_API_TABLES));
  const tables = [...Object.values(exported).filter(isRegisteredTable), StoredRequestLog];
  return new Map(tables.map((table) => [getMetadata(table, DatumStaticMetadata).tableName ?? table.name, table]));
}

/**
 * Requests that each name the user in one place of what the capture stores:
 * the path of a route, the path of no route, the second value of a repeated
 * query parameter, the user agent, a kept header, the request id, the request
 * body and the response body.
 */
function requestsNaming({ userId, email }: UserDataSubject): [string, RequestInit][] {
  const ticket = { "x-ticket": "t-1" };
  const json = { "content-type": "application/json" };
  return [
    [`/fx/orders/${userId}/lines`, { method: "POST", headers: json, body: JSON.stringify({ sku: "a", quantity: 1 }) }],
    [`/fx/members/${userId}`, {}],
    [`/fx/named/page?member=x&member=${encodeURIComponent(email)}`, { headers: ticket }],
    ["/fx/named/page", { headers: { ...ticket, "user-agent": `fixture-agent ${email}` } }],
    ["/fx/named/page", { headers: { ...ticket, referer: `https://client.example.org/members/${userId}` } }],
    ["/fx/named/page", { headers: { ...ticket, "x-request-id": userId } }],
    ["/fx/echo", { method: "POST", headers: json, body: JSON.stringify({ member: email }) }],
    ["/fx/inline/private", { headers: { "x-user": userId } }],
  ];
}

async function logsNaming(requestLog: typeof Table, { userId }: UserDataSubject): Promise<number> {
  const rows: unknown[] = await requestLog.table(CROSS_INSTANCE).run();
  return rows.filter((row) => JSON.stringify(row).toLowerCase().includes(userId.toLowerCase())).length;
}

/** Sends the requests naming the user through the API, and waits until the capture stored each of them. */
async function sendRequestsNaming(requestLog: typeof Table, subject: UserDataSubject): Promise<void> {
  const requests = requestsNaming(subject);
  for (const [path, init] of requests) {
    await fetch(`http://127.0.0.1:${process.env.PORT}${path}`, init);
  }
  const deadline = Date.now() + CAPTURE_TIMEOUT_MS;
  while ((await logsNaming(requestLog, subject)) < requests.length) {
    if (Date.now() > deadline) throw new Error("the capture did not store the requests naming the user");
    await new Promise((done) => setTimeout(done, CAPTURE_POLL_MS));
  }
}

/**
 * Runs `assertUserDataContract` inside the backend, over the dms-api tables
 * the body sorts into `erased` and `none`. With `recorded`, which names the
 * user a while longer and is not checked, they must name every table the module
 * registers. Each run stores a user by sending API traffic that names them.
 * Answers `{ failure: null }`, or the contract's findings. Only the e2e
 * playground serves it.
 */
export class FixtureUserDataController extends Controller("/fixture-api") {
  @Post("/user-data-contract")
  async userDataContract(@JSONBody() body: unknown) {
    const policy = policySchema.parse(body);
    const tables = await moduleTables();
    const named = [...policy.erased, ...policy.recorded, ...policy.none];
    const unsorted = [...tables.keys()].filter((name) => !named.includes(name));
    const unknown = named.filter((name) => !tables.has(name));
    if (unsorted.length > 0 || unknown.length > 0) {
      return new HTTPResult(400, { unsorted, unknown });
    }
    const pick = (names: string[]) => names.flatMap((name) => tables.get(name) ?? []);
    const store = (subject: UserDataSubject) => sendRequestsNaming(StoredRequestLog, subject);
    try {
      await assertUserDataContract({ userData: "erased", tables: pick(policy.erased), store });
      await assertUserDataContract({ userData: "none", tables: pick(policy.none), store });
      return { failure: null };
    } catch (error) {
      return { failure: error instanceof Error ? error.message : String(error) };
    }
  }
}
