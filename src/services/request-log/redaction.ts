import type { JsonValue } from "@antelopejs/interface-dms/base/types/json";
import { getConfig } from "@/config";
import { isNumber, isObject, isString } from "@/guards";
import {
  REQUEST_LOG_DEFAULT_HEADERS,
  TESTER_SOURCE_HEADER,
} from "@/types/constants";
import { parseExactJson } from "../exact-json";
import { type BodyValue, bodyText } from "./body";

const REDACTED = "[REDACTED]";
const MAX_REDACTION_DEPTH = 32;

/**
 * How a word of the list is looked for in a key, once the key is split into
 * lower-cased words on case changes, digits and separators (`cardNumber`,
 * `X-Api-Key`, `card_cvc2`):
 *  - `anywhere`: in the key with its separators removed (`clientSecret`,
 *    `x-api-key`);
 *  - `suffix`: as a word or the end of one (`accessToken`, `accesstoken`,
 *    `totp`);
 *  - `word`: as a whole word only (`userPin`, not `spin`);
 *  - `last`: as the key's last word (`creditCard`, not `cardBrand`).
 *
 * Short words go by words: looked for anywhere, `otp` would hide `footprint`
 * and `isNotPaid`, and `pan` would hide `company`.
 */
type KeyMatch = "anywhere" | "suffix" | "word" | "last";

const KEY_RULES: ReadonlyArray<readonly [string, KeyMatch]> = [
  ["password", "anywhere"],
  ["passwd", "anywhere"],
  ["secret", "anywhere"],
  ["authorization", "anywhere"],
  ["cookie", "anywhere"],
  ["apikey", "anywhere"],
  ["privatekey", "anywhere"],
  ["credential", "anywhere"],
  ["recoverycode", "anywhere"],
  ["backupcode", "anywhere"],
  ["cardnumber", "anywhere"],
  ["securitycode", "anywhere"],
  ["pincode", "anywhere"],
  ["token", "suffix"],
  ["otp", "suffix"],
  ["cvc", "suffix"],
  ["cvv", "suffix"],
  ["cvn", "suffix"],
  ["iban", "suffix"],
  ["pin", "word"],
  ["pan", "word"],
  ["ssn", "word"],
  ["card", "last"],
];

/**
 * Words a key is redacted for (see {@link KeyMatch} for how each is looked
 * for). Listed on the Settings page, read-only. Values are also redacted
 * whatever their key when they read as a payment card number.
 */
export const REDACTED_KEY_WORDS: readonly string[] = KEY_RULES.map(
  ([word]) => word,
);

/** `X-Api-Key` → `x api key`; `cardCVC2` → `card cvc 2`; `APIKey` → `api key`. */
function keyWords(key: string): string[] {
  return (
    key
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z])(?=[A-Z][a-z])/g, "$1 ")
      .toLowerCase()
      .match(/[a-z]+|[0-9]+/g) ?? []
  );
}

/** Identifies credential-bearing keys independently of case and separators. */
export function isSensitiveKey(key: string): boolean {
  const words = keyWords(key);
  const joined = words.join("");
  return KEY_RULES.some(([word, match]) => {
    switch (match) {
      case "anywhere":
        return joined.includes(word);
      case "suffix":
        return words.some((each) => each.endsWith(word));
      case "word":
        return words.includes(word);
      case "last":
        return words.at(-1) === word;
    }
  });
}

/**
 * Whether a credential profile of the configuration sends the header, in lower
 * case. A profile may also send an `accept` or a `user-agent`: the headers
 * captured by default say nothing secret.
 */
function isProfileHeader(name: string): boolean {
  if (REQUEST_LOG_DEFAULT_HEADERS.some((header) => header === name)) {
    return false;
  }
  return Object.values(getConfig().automationCredentials ?? {}).some(
    ({ headers }) =>
      Object.keys(headers).some((header) => header.toLowerCase() === name),
  );
}

/**
 * Headers never stored: the ones named like a credential, the ones a
 * credential profile sends, and the Tester's token, which would let a reader
 * of the logs pass for the Tester.
 */
export function isSensitiveHeader(name: string): boolean {
  const header = name.toLowerCase();
  return (
    header === TESTER_SOURCE_HEADER ||
    isSensitiveKey(name) ||
    isProfileHeader(header)
  );
}

/**
 * A run of 13 digits or more, a space or a dash allowed between two: a card
 * number may be one part of it, beside an expiry date or another number.
 */
const DIGIT_RUN = /(?<![0-9])[0-9](?:[ -]?[0-9]){12,}/g;

const CARD_MAX_DIGITS = 19;
/** Cards are written in groups of 3 digits or more: `10 20 30` is a list. */
const CARD_MIN_GROUP = 3;

/** The Luhn checksum every payment card number carries. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/**
 * The issuer prefixes and lengths of the card networks: Visa, Mastercard,
 * American Express, Discover, JCB, UnionPay and Diners Club. A long numeric
 * id (an order number, a Snowflake id) passes the Luhn check one time in ten:
 * it must also be shaped like a card of a network to be redacted.
 */
const CARD_NETWORKS: ReadonlyArray<{ prefix: RegExp; lengths: number[] }> = [
  { prefix: /^4/, lengths: [13, 16, 19] },
  {
    prefix: /^(?:5[1-5]|222[1-9]|22[3-9][0-9]|2[3-6][0-9]{2}|27[01][0-9]|2720)/,
    lengths: [16],
  },
  { prefix: /^3[47]/, lengths: [15] },
  { prefix: /^(?:6011|64[4-9]|65)/, lengths: [16, 17, 18, 19] },
  { prefix: /^35(?:2[89]|[3-8][0-9])/, lengths: [16, 17, 18, 19] },
  { prefix: /^62/, lengths: [16, 17, 18, 19] },
  { prefix: /^3(?:0[0-5]|[689])/, lengths: [14, 15, 16, 17, 18, 19] },
];

/** Whether `digits` read as a payment card number: a network's, Luhn-valid. */
export function isCardNumber(digits: string): boolean {
  return (
    CARD_NETWORKS.some(
      ({ prefix, lengths }) =>
        lengths.includes(digits.length) && prefix.test(digits),
    ) && passesLuhn(digits)
  );
}

/**
 * How many of `parts`, digit groups and the separators between them in turn,
 * the longest card number starting at the group `start` spans. 0 without one.
 */
function cardSpan(parts: readonly string[], start: number): number {
  let digits = "";
  let span = 0;
  for (let at = start; at < parts.length; at += 2) {
    digits += parts[at];
    if (parts[at].length < CARD_MIN_GROUP) break;
    if (digits.length > CARD_MAX_DIGITS) break;
    if (isCardNumber(digits)) span = at - start + 1;
  }
  return span;
}

/** A `name=value` of the query or the fragment of a link. */
const LINK_PARAMETER = /([?&#])([^?&#=\s]+)=([^&#\s"<>]+)/g;

function percentDecoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Counts what one redaction pass replaced. */
class Redactor {
  count = 0;

  /** {@link isSensitiveKey} of each key this pass has met: rows of a list repeat their keys. */
  private readonly sensitiveKeys = new Map<string, boolean>();

  private isSensitive(key: string): boolean {
    let sensitive = this.sensitiveKeys.get(key);
    if (sensitive === undefined) {
      sensitive = isSensitiveKey(key);
      this.sensitiveKeys.set(key, sensitive);
    }
    return sensitive;
  }

  /** `text` with every card number in it replaced. */
  text(text: string): string {
    return text.replace(DIGIT_RUN, (run) => {
      if (isCardNumber(run.replace(/[ -]/g, ""))) {
        this.count++;
        return REDACTED;
      }
      const parts = run.split(/([ -])/);
      let kept = "";
      let at = 0;
      while (at < parts.length) {
        const span = cardSpan(parts, at);
        if (span) this.count++;
        const end = at + (span || 1);
        kept += (span ? REDACTED : parts[at]) + (parts[end] ?? "");
        at = end + 1;
      }
      return kept;
    });
  }

  /** {@link text}, with the parameters of the links in it redacted by name. */
  links(text: string): string {
    return this.text(
      text.replace(LINK_PARAMETER, (parameter, mark: string, name: string) => {
        if (!this.isSensitive(percentDecoded(name))) return parameter;
        this.count++;
        return `${mark}${name}=${REDACTED}`;
      }),
    );
  }

  value(value: JsonValue, depth = 0): JsonValue {
    if (depth >= MAX_REDACTION_DEPTH) {
      this.count++;
      return REDACTED;
    }
    if (JSON.isRawJSON(value)) {
      return this.text(value.rawJSON) === REDACTED ? REDACTED : value;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.value(item, depth + 1));
    }
    if (isString(value)) return this.text(value);
    if (isNumber(value) && Number.isSafeInteger(value)) {
      const redacted = this.text(String(value));
      return redacted === REDACTED ? redacted : value;
    }
    if (!isObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]): [string, JsonValue] => {
        if (!this.isSensitive(key)) return [key, this.value(item, depth + 1)];
        this.count++;
        return [key, REDACTED];
      }),
    );
  }

  params(params: URLSearchParams): URLSearchParams {
    return new URLSearchParams(
      [...params].map(([key, value]) => {
        if (!this.isSensitive(key)) return [key, this.text(value)];
        this.count++;
        return [key, REDACTED];
      }),
    );
  }
}

/** A redacted copy, and the number of values the redaction replaced. */
export interface Redacted<T> {
  value: T;
  redacted: number;
}

function redactWith<T>(redact: (redactor: Redactor) => T): Redacted<T> {
  const redactor = new Redactor();
  const value = redact(redactor);
  return { value, redacted: redactor.count };
}

/**
 * Copies structured data without retaining values under credential keys, nor
 * card numbers under any key.
 */
export function redactValue(value: JsonValue): Redacted<JsonValue> {
  return redactWith((redactor) => redactor.value(value));
}

/** Redacts query parameters while retaining repeated non-sensitive values. */
export function redactSearchParams(
  params: URLSearchParams,
): Redacted<URLSearchParams> {
  return redactWith((redactor) => redactor.params(params));
}

/** A header's value without the secrets of the links in it, nor card numbers. */
export function redactHeaderValue(value: string): string {
  return redactWith((redactor) => redactor.links(value)).value;
}

/** `text` without the card numbers in it. */
export function redactCards(text: string): string {
  return redactWith((redactor) => redactor.text(text)).value;
}

/** A body as stored, or why it is not. */
export interface SanitizedBody {
  text?: string;
  omitted?: "not-json" | "malformed";
  redacted: number;
}

/**
 * Omits unstructured or malformed bodies that cannot be safely key-redacted. A
 * JSON scalar has no key to redact by: a bare string may be a token. A body a
 * handler set as an object is redacted in the JSON form a client receives, so a
 * `Date` or a `toJSON` instance is stored as it was sent.
 */
export function sanitizeBody(
  body: BodyValue,
  contentType: string,
): SanitizedBody {
  const mediaType = contentType.split(";")[0].trim().toLowerCase();
  const text = body.kind === "text" ? bodyText(body.raw) : undefined;
  const isForm = mediaType === "application/x-www-form-urlencoded";
  if (
    !isForm &&
    mediaType !== "application/json" &&
    !mediaType.endsWith("+json")
  ) {
    return { omitted: "not-json", redacted: 0 };
  }
  try {
    if (isForm) {
      if (text === undefined) return { omitted: "malformed", redacted: 0 };
      const { value, redacted } = redactSearchParams(new URLSearchParams(text));
      return { text: value.toString(), redacted };
    }
    if (text === undefined && body.kind !== "data") {
      return { omitted: "not-json", redacted: 0 };
    }
    const serialised: string | undefined =
      body.kind === "data" ? JSON.stringify(body.data) : text;
    const parsed =
      serialised === undefined ? undefined : parseExactJson(serialised);
    if (!isObject(parsed) || JSON.isRawJSON(parsed)) {
      return { omitted: "not-json", redacted: 0 };
    }
    const { value, redacted } = redactValue(parsed);
    return { text: JSON.stringify(value), redacted };
  } catch {
    return { omitted: "malformed", redacted: 0 };
  }
}
