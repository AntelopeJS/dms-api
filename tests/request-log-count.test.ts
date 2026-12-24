import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type EventAggregateRow,
  type EventStoreProvider,
  internal,
  type StoredEvent,
} from "@antelopejs/interface-event-store";
import { expect, it } from "vitest";
import { requestLogs } from "@/db";
import { isString } from "@/guards";
import { isSelected, valueAt } from "./helpers/events";

type CountedGroup = EventAggregateRow & { requests: number };

/** Provides a store that counts `rows`, and returns the groups it answers with. */
function serveCounts(rows: readonly StoredEvent[]): EventAggregateRow[] {
  const answered: EventAggregateRow[] = [];
  const store: Pick<EventStoreProvider, "aggregate" | "count"> = {
    count: (selection) =>
      Promise.resolve(rows.filter((row) => isSelected(row, selection)).length),
    aggregate: (selection, { groups }) => {
      const found = new Map<string, CountedGroup>();
      for (const row of rows) {
        if (!isSelected(row, selection)) continue;
        const values = groups.map((group) => {
          const held = "path" in group ? valueAt(row, group.path) : null;
          return [group.as, isString(held) ? held : null] as const;
        });
        const key = JSON.stringify(values);
        const group = found.get(key) ?? {
          ...Object.fromEntries(values),
          requests: 0,
        };
        group.requests += 1;
        found.set(key, group);
      }
      answered.push(...found.values());
      return Promise.resolve([...found.values()]);
    },
  };
  ImplementInterface(
    { aggregate: internal.aggregate, count: internal.count },
    store,
  );
  return answered;
}

function requested(
  method: string,
  uri: string,
  fields: Partial<StoredEvent> = {},
): StoredEvent {
  const _id = `${method} ${uri} ${JSON.stringify(fields)}`;
  return { _id, timestamp: new Date(), method, uri, ...fields };
}

it("counts a scope as its list shows it, without a group per path no route answers", async () => {
  const orders = "/api/orders";
  const scanned = Array.from({ length: 500 }, (_, index) =>
    requested("GET", `/wp-admin/${index}`),
  );
  const answered = serveCounts([
    requested("GET", orders, { routeId: "orders" }),
    requested("HEAD", orders, { routeId: "orders", routeMethod: "GET" }),
    requested("POST", "/hook", { routeId: "hook", routeMethod: "ANY" }),
    requested("GET", orders),
    requested("POST", orders, { routeId: "new-order" }),
    requested("GET", "/hook", { routeId: "hook", routeMethod: "ANY" }),
    requested("POST", orders),
    requested("GET", "/api/members", { routeId: "members" }),
    ...scanned,
  ]);

  const { total } = await requestLogs.list(
    { routeKeys: [`GET:${orders}`, "ANY:/hook"] },
    { limit: 0 },
  );

  expect(total).toBe(5);
  expect(answered.length).toBeLessThan(10);
});
