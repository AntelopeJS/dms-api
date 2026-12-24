import type {
  EventCondition,
  EventPath,
} from "@antelopejs/interface-event-store";
import type { RequestLog } from "../tables/request_log.table";

/** One condition on the logged requests. */
export type LogCondition = EventCondition<EventPath<RequestLog>>;

/** Shape of a request id (a UUID), hex digit by hex digit. */
const UUID_LAYOUT = "hhhhhhhh-hhhh-hhhh-hhhh-hhhhhhhhhhhh";
/** Shortest id prefix searched as an id: the 8 digits the table shows. */
const MIN_ID_PREFIX = 8;

/**
 * The search, lower-cased, when it reads as a request id or the start of one
 * (`60035cef`, `60035cef-4a`): looked up among the ids, not by reading every
 * path and message for it.
 */
export function requestIdPrefix(search: string): string | undefined {
  const value = search.trim().toLowerCase();
  if (value.length < MIN_ID_PREFIX || value.length > UUID_LAYOUT.length) {
    return undefined;
  }
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    const fits =
      UUID_LAYOUT[index] === "-" ? char === "-" : /[0-9a-f]/.test(char);
    if (!fits) return undefined;
  }
  return value;
}

/**
 * What ends the range of the ids starting with a prefix: the first letter past
 * the hex digits. Stores agree on the order of digits and lower-case letters
 * only.
 */
const ID_PREFIX_END = "g";

/**
 * How a typed character appears in a stored path: the URL parser stores a
 * path percent-encoded (`é` as `%C3%A9`), spaces, quotes, `<>`, backticks and
 * braces too.
 */
export function pathEncoded(search: string): string {
  return search.replace(/[^\x21-\x7e]|["<>`{}]/gu, (char) =>
    encodeURIComponent(char),
  );
}

/**
 * A request id, or its first digits, is looked up as a range of ids. Any
 * other search reads the path, as typed or as stored percent-encoded, and the
 * error message of every request of the period.
 */
export function* searchConditions(search: string): Generator<LogCondition> {
  const prefix = requestIdPrefix(search);
  if (prefix) {
    yield { field: "_id", op: "gte", value: prefix };
    yield { field: "_id", op: "lt", value: `${prefix}${ID_PREFIX_END}` };
    return;
  }
  yield {
    any: [...new Set([search, pathEncoded(search)])].flatMap(
      (value): LogCondition[] => [
        { field: "rawPath", op: "contains", value },
        { field: "error.message", op: "contains", value },
      ],
    ),
  };
}

const PERCENT_ENCODED = /(?:%[0-9a-f]{2})+/gi;

function percentDecoded(text: string): string {
  return text.replace(PERCENT_ENCODED, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/**
 * Whether `text` holds one of `names`, in any case, percent-encoded or not. The
 * text may be JSON, with JSON texts inside: the backslashes that escape their
 * quotes are left out.
 */
export function mentions(text: string, names: readonly string[]): boolean {
  const plain = text.replaceAll("\\", "");
  const texts = [plain, percentDecoded(plain)].map((each) =>
    each.toLowerCase(),
  );
  return names.some((name) =>
    texts.some((each) => each.includes(name.toLowerCase())),
  );
}
