import type { JsonValue } from "@antelopejs/interface-dms/base/types/json";
import { isJsonValue, isNumber } from "@/guards";

/** A number `JSON.stringify` writes with the digits it was read with. */
type RawJson = { readonly rawJSON: string };

declare global {
  interface JSON {
    /** Tells `reviver` the text each scalar was read from. */
    parse(
      text: string,
      reviver: (
        key: string,
        value: JsonValue,
        context: { source?: string },
      ) => JsonValue,
    ): JsonValue;
    rawJSON(text: string): RawJson;
    isRawJSON(value: unknown): value is RawJson;
  }
}

const LONG_INTEGER = /\d{16}/;
const INTEGER = /^-?\d+$/;

/**
 * `JSON.parse`, where an integer past 2^53, which a number would round to
 * another one, comes as the `JSON.rawJSON` of its digits.
 */
export function parseExactJson(text: string): JsonValue {
  if (!LONG_INTEGER.test(text)) {
    const parsed: unknown = JSON.parse(text);
    if (!isJsonValue(parsed)) throw new SyntaxError("Not JSON");
    return parsed;
  }
  return JSON.parse(text, (_key, value, { source }) =>
    isNumber(value) &&
    !Number.isSafeInteger(value) &&
    source !== undefined &&
    INTEGER.test(source)
      ? JSON.rawJSON(source)
      : value,
  );
}
