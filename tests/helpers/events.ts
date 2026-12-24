import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type EventCondition,
  type EventCursor,
  type EventSelection,
  type EventStoreProvider,
  type StoredEvent,
  internal,
} from "@antelopejs/interface-event-store";

const TIME_FIELD = "timestamp";

function timeOf(event: StoredEvent): number {
  return Number(event[TIME_FIELD]);
}

/** What `event` holds in a field, `null` when it is empty. */
export function valueAt(event: StoredEvent, field: string) {
  return Object.hasOwn(event, field) ? (event[field] ?? null) : null;
}

function meets(event: StoredEvent, condition: EventCondition): boolean {
  if ("any" in condition) {
    return condition.any.some((each) => meets(event, each));
  }
  if ("all" in condition) {
    return condition.all.every((each) => meets(event, each));
  }
  if ("op" in condition) {
    const held = valueAt(event, condition.field);
    if (condition.op === "eq") return held === condition.value;
    if (condition.op === "ne") return held !== condition.value;
    if (condition.op === "in") {
      return condition.value.some((value) => value === held);
    }
  }
  throw new Error(`The test store answers no ${JSON.stringify(condition)}`);
}

/** Whether a call on `selection` is about `event`. */
export function isSelected(
  event: StoredEvent,
  selection: EventSelection,
): boolean {
  const { from, to, filter } = selection;
  const time = timeOf(event);
  return (
    (!from || time >= from.getTime()) &&
    (!to || time < to.getTime()) &&
    filter.every((condition) => meets(event, condition))
  );
}

function byTime(left: StoredEvent, right: StoredEvent): number {
  return timeOf(left) - timeOf(right) || (left._id < right._id ? -1 : 1);
}

function isPast(event: StoredEvent, cursor: EventCursor | undefined): boolean {
  if (!cursor) return true;
  const time = cursor.time.getTime();
  return (
    timeOf(event) > time || (timeOf(event) === time && event._id > cursor.id)
  );
}

/**
 * Provides the event store in memory, holding `rows`, and returns what it
 * stores. The events appended later become readable `delaysMs` after their
 * append, one delay each in turn, so a longer delay before a shorter one makes
 * them readable out of order. It reads in time order, oldest first or a page
 * without a cursor, on `eq`, `ne` and `in` conditions, rewrites, and refuses
 * the rest.
 */
export function serveEvents(
  rows: readonly StoredEvent[] = [],
  delaysMs: readonly number[] = [0],
): StoredEvent[] {
  const stored = [...rows];
  const readableAt = new Map<string, number>();
  let appended = 0;
  const readable = (selection: EventSelection) =>
    stored.filter(
      (event) =>
        (readableAt.get(event._id) ?? 0) <= Date.now() &&
        isSelected(event, selection),
    );
  const store: Pick<EventStoreProvider, "append" | "read" | "rewrite"> = {
    append: (_partition, events) => {
      for (const event of events) {
        const delay = delaysMs[appended % delaysMs.length] ?? 0;
        readableAt.set(event._id, Date.now() + delay);
        stored.push(event);
        appended += 1;
      }
      return Promise.resolve();
    },
    read: (selection, { sort, after, offset, limit }) => {
      if (sort.field !== TIME_FIELD || (after && sort.direction === "desc")) {
        throw new Error(`The test store reads no ${JSON.stringify(sort)}`);
      }
      const events = readable(selection)
        .filter((event) => isPast(event, after))
        .toSorted(byTime);
      if (sort.direction === "desc") events.reverse();
      return Promise.resolve(
        events
          .slice(offset, offset + limit)
          .map((event) => structuredClone(event)),
      );
    },
    rewrite: (selection, set) => {
      for (const event of readable(selection)) Object.assign(event, set);
      return Promise.resolve();
    },
  };
  ImplementInterface(
    { append: internal.append, read: internal.read, rewrite: internal.rewrite },
    store,
  );
  return stored;
}
