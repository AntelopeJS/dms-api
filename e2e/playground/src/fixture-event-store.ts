import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { DatumStaticMetadata, getMetadata, Table } from "@antelopejs/interface-database-decorators";
import { z } from "zod";

/** The event store interface of the checkout, which dms-api already loaded: the playground installs none. */
const EVENT_STORE = resolve(realpathSync(resolve(__dirname, "../../..")), "node_modules/@antelopejs/interface-event-store");

function isPurge(value: unknown): value is () => Promise<void> {
  return typeof value === "function";
}

const eventStoreSchema = z.looseObject({ ApplyEventRetention: z.custom<() => Promise<void>>(isPurge) });

/** Applies the retention of every stream now, as an event store does once a night. */
export async function applyRetentions(): Promise<void> {
  const { ApplyEventRetention } = eventStoreSchema.parse(await import(EVENT_STORE));
  await ApplyEventRetention();
}

/**
 * The rows of the request log as the playground's event store keeps them, in
 * the database. Not registered: the store declares the table.
 */
export class StoredRequestLog extends Table {}

Object.assign(getMetadata(StoredRequestLog, DatumStaticMetadata), {
  tableName: "request_log",
  schemaName: "dms-api",
});
