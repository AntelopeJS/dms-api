import { randomUUID } from "node:crypto";
import { type Db, MongoClient } from "mongodb";
import { z } from "zod";
import type { Dms } from "./dms";
import type { Json } from "./json";

const MS_PER_DAY = 86_400_000;

async function withDatabase<T>(
  dms: Dms,
  body: (db: Db) => Promise<T>,
): Promise<T> {
  const client = new MongoClient(dms.backend.mongoUrl);
  await client.connect();
  try {
    return await body(client.db(dms.backend.database));
  } finally {
    await client.close();
  }
}

/** The first millisecond of the local day `daysAgo` days back, how the module keys its per-day statistics. */
export function dayStart(daysAgo: number): number {
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - daysAgo,
  ).getTime();
}

/** Request logs `minutesAgo` or `daysAgo` old, one second apart, stored the way the capture stores them. */
export interface LogBatch {
  daysAgo?: number;
  minutesAgo?: number;
  count: number;
  method?: string;
  uri?: string;
  /** No route answered the requests. */
  isStray?: boolean;
  statusCode?: number;
  message?: string;
  source?: string;
  /** `null` stores no query. */
  query?: Record<string, string | string[]> | null;
  requestHeaders?: Record<string, string>;
  requestBody?: string;
  responseBody?: string;
  responseTimeMs?: number;
}

/** Inserts request logs, as the capture stores them, with the user agent `seed`. */
export async function seedLogs(dms: Dms, batch: LogBatch): Promise<void> {
  const age =
    batch.minutesAgo === undefined
      ? (batch.daysAgo ?? 0) * MS_PER_DAY
      : batch.minutesAgo * 60_000;
  const rows = Array.from({ length: batch.count }, (_, index) => ({
    _id: randomUUID(),
    timestamp: new Date(Date.now() - age + index * 1000),
    method: batch.method ?? "GET",
    uri: batch.uri ?? "/fx/ok",
    rawPath: batch.uri ?? "/fx/ok",
    statusCode: batch.statusCode ?? 200,
    responseTimeMs: batch.responseTimeMs ?? 5,
    error: batch.message ? { message: batch.message } : null,
    routeId: batch.isStray ? null : "seeded",
    routeMethod: null,
    source: batch.source ?? null,
    requestId: null,
    ip: "::1",
    userAgent: "seed",
    pathParams: {},
    query: batch.query === undefined ? {} : batch.query,
    requestHeaders: batch.requestHeaders ?? {},
    requestBody: batch.requestBody ?? null,
    requestBodyTruncated: false,
    requestBodyOmitted: batch.requestBody === undefined ? "empty" : null,
    requestBodySize: null,
    responseHeaders: {},
    responseBody: batch.responseBody ?? null,
    responseBodyTruncated: false,
    responseBodyOmitted: batch.responseBody === undefined ? "empty" : null,
    responseBodySize: null,
    redactions: { query: 0, requestBody: 0, responseBody: 0, headers: [] },
    _instance: null,
  }));
  await withDatabase(dms, (db) =>
    db.collection<{ _id: string }>("dms-api__request_log").insertMany(rows),
  );
}

const profiledSchema = z.object({
  responseLength: z.number(),
  docsExamined: z.number().default(0),
});

/** The bytes MongoDB answered to the reads of the request logs while `body` ran, and the requests it examined for them. */
export async function requestLogReads(
  dms: Dms,
  body: () => Promise<void>,
): Promise<{ bytes: number; examined: number }> {
  return withDatabase(dms, async (db) => {
    const since = new Date();
    await db.command({ profile: 2 });
    try {
      await body();
    } finally {
      await db.command({ profile: 0 });
    }
    const reads = await db
      .collection("system.profile")
      .find({
        ns: `${dms.backend.database}.dms-api__request_log`,
        responseLength: { $exists: true },
        ts: { $gte: since },
      })
      .toArray();
    const profiled = z.array(profiledSchema).parse(reads);
    return {
      bytes: profiled.reduce((total, read) => total + read.responseLength, 0),
      examined: profiled.reduce((total, read) => total + read.docsExamined, 0),
    };
  });
}

/** A day of statistics of a route, `daysAgo` days back, `zoneHours` ahead of UTC when the backend does not run in the zone of the tests. */
export interface StatisticsDay {
  method: string;
  uri: string;
  daysAgo: number;
  zoneHours?: number;
  requests: number;
  serverErrors?: number;
  clientErrors?: number;
  averageMs?: number;
}

function dayStartIn(zoneHours: number, daysAgo: number): number {
  const ahead = zoneHours * 3_600_000;
  const today = Math.floor((Date.now() + ahead) / MS_PER_DAY) - daysAgo;
  return today * MS_PER_DAY - ahead;
}

/**
 * Adds a day of statistics to a route, in the table the versions before the
 * event store kept them in. The next start of the backend copies them: wait for
 * {@link statisticsCopied}.
 */
export async function seedStatistics(
  dms: Dms,
  day: StatisticsDay,
): Promise<void> {
  const average = day.averageMs ?? 10;
  const entry = {
    day:
      day.zoneHours === undefined
        ? dayStart(day.daysAgo)
        : dayStartIn(day.zoneHours, day.daysAgo),
    requestsCount: day.requests,
    averageResponseTime: average,
    minResponseTime: average,
    maxResponseTime: average,
    totalResponseTime: average * day.requests,
    clientErrorsCount: day.clientErrors ?? 0,
    serverErrorsCount: day.serverErrors ?? 0,
    timedRequestsCount: day.requests,
    latencyHistogram: [day.requests, ...Array.from({ length: 17 }, () => 0)],
  };
  await withDatabase(dms, (db) =>
    db.collection<{ _id: string }>("dms-api__routes_statistics").updateOne(
      { _id: `${day.method}:${day.uri}` },
      {
        $push: { statistics: entry },
        $setOnInsert: {
          method: day.method,
          uri: day.uri,
          revision: randomUUID(),
          _instance: null,
        },
      },
      { upsert: true },
    ),
  );
}

/**
 * Waits until the backend's log since `from` says it copied the seeded
 * statistics, for 30 seconds at most, and returns how many days: 0 when it
 * never said so.
 */
export async function statisticsCopied(
  dms: Dms,
  from: number,
): Promise<number> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const copied = /copied (\d+) day\(s\) of route statistics/.exec(
      dms.backend.logSince(from),
    );
    if (copied || Date.now() > deadline) return Number(copied?.[1] ?? 0);
    await new Promise((done) => setTimeout(done, 200));
  }
}

/** The documents of a collection of the test's database that match `filter`, each parsed with `schema`. */
export async function readDocuments<T extends z.ZodTypeAny>(
  dms: Dms,
  collection: string,
  schema: T,
  filter: { [key: string]: Json } = {},
): Promise<z.infer<T>[]> {
  const documents = await withDatabase(dms, (db) =>
    db.collection(collection).find(filter).toArray(),
  );
  return z.array(schema).parse(documents);
}

/** Stores `refs` as the routes the route watch saw last, under a revision no live set has. */
export async function seedRouteWatch(dms: Dms, refs: string[]): Promise<void> {
  await withDatabase(dms, (db) =>
    db
      .collection<{
        _id: string;
        routes: { ref: string; module: null; own: boolean }[];
        revision: string;
        updatedAt: Date;
        _instance: null;
      }>("dms-api__route_watch")
      .insertOne({
        _id: "registered",
        routes: refs.map((ref) => ({ ref, module: null, own: false })),
        revision: "seeded",
        updatedAt: new Date(),
        _instance: null,
      }),
  );
}

/** Records a deleted member whose request logs a stop left as they were. */
export async function seedMemberErasure(
  dms: Dms,
  { userId, ...member }: { userId: string; email: string; deletedAt: Date },
): Promise<void> {
  await withDatabase(dms, (db) =>
    db
      .collection<{
        _id: string;
        email: string;
        deletedAt: Date;
        _instance: null;
      }>("dms-api__member_erasures")
      .insertOne({ _id: userId, ...member, _instance: null }),
  );
}
