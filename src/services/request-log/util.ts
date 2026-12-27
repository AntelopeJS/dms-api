import type { HTTPResult, RequestContext } from "@antelopejs/interface-api";
import type { IncomingHttpHeaders } from "node:http";
import type { RequestLogBodyOmission } from "@/db/tables/request_log.table";
import {
  isStatusCarrier,
  isBodyCarrier,
  isFunction,
  isNumber,
  isObject,
} from "@/guards";
import { HTTP_STATUS_OK } from "@/types/constants";
import { type BodyValue, NO_BODY, parseBody } from "./body";
import {
  isSensitiveHeader,
  redactHeaderValue,
  redactSearchParams,
  sanitizeBody,
} from "./redaction";

/**
 * The allow-listed headers, lower-cased, the links in them redacted.
 * Allow-listed names that hold a secret (see {@link isSensitiveHeader}) are
 * never stored; they are added to `dropped` when given, so the console can say
 * which headers it left out.
 */
export function pickHeaders(
  headers: IncomingHttpHeaders | Record<string, string | string[] | undefined>,
  allowList: ReadonlyArray<string>,
  dropped?: string[],
) {
  const out: Record<string, string> = {};
  const allow = new Set(allowList.map((h) => h.trim().toLowerCase()));
  for (const [name, value] of Object.entries(headers)) {
    if (!allow.has(name.toLowerCase())) continue;
    if (value === undefined) continue;
    if (isSensitiveHeader(name)) {
      dropped?.push(name.toLowerCase());
      continue;
    }
    out[name.toLowerCase()] = redactHeaderValue(
      Array.isArray(value) ? value.join(", ") : value,
    );
  }
  return out;
}

export interface CapturedBody {
  body?: string;
  truncated: boolean;
  /** Why no body is stored; absent when one is. */
  omitted?: RequestLogBodyOmission;
  /** Values the redaction replaced in the stored body. */
  redacted: number;
  /** Bytes of the whole body, when only its start is stored. */
  size?: number;
}

/** No body stored, and why. */
export function omittedBody(reason: RequestLogBodyOmission): CapturedBody {
  return { truncated: false, omitted: reason, redacted: 0 };
}

/**
 * The body to store, redacted and cut at `maxBytes`, or why it is not stored.
 * JSON and forms only: what the redaction can read by key.
 */
export function captureBody(
  body: BodyValue,
  contentType: string | undefined,
  maxBytes: number,
): CapturedBody {
  if (body.kind === "none" || (body.kind === "text" && body.raw.length === 0)) {
    return omittedBody("empty");
  }
  if (maxBytes <= 0) return omittedBody("disabled");
  const sanitized = sanitizeBody(body, contentType ?? "");
  if (sanitized.text === undefined) {
    return omittedBody(sanitized.omitted ?? "not-json");
  }
  const { text, redacted } = sanitized;
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length > maxBytes) {
    return {
      body: utf8Prefix(bytes, maxBytes),
      truncated: true,
      redacted,
      size: bytes.length,
    };
  }
  return { body: text, truncated: false, redacted };
}

/**
 * The first `maxBytes` bytes of UTF-8 text, without a character cut in two: a
 * continuation byte (10xxxxxx) at the cut belongs to the character before it,
 * so the cut moves before that character's first byte.
 */
function utf8Prefix(bytes: Buffer, maxBytes: number): string {
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

/** The query of `url` as a record, redacted, and how many values were. */
export function queryToRecord(url: URL) {
  const { value: params, redacted } = redactSearchParams(url.searchParams);
  const query = Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key);
      return [key, values.length > 1 ? values : values[0]];
    }),
  );
  return { query, redacted };
}

/**
 * The status of a response or a thrown HTTPResult: its `getStatus()`, falling
 * through to `statusCode` then `status` when that throws or does not return a
 * number, 200 otherwise.
 */
export function extractStatusCode(value: RequestContext["error"]): number {
  if (!isObject(value)) return HTTP_STATUS_OK;
  if (isStatusCarrier(value)) {
    try {
      const status: unknown = value.getStatus();
      if (isNumber(status)) return status;
    } catch {}
  }
  if ("statusCode" in value && isNumber(value.statusCode)) {
    return value.statusCode;
  }
  if ("status" in value && isNumber(value.status)) return value.status;
  return HTTP_STATUS_OK;
}

/**
 * The body of a thrown value or a response: its `getBody()`, or its `body`
 * when it has no such method. None when there is neither or `getBody` throws.
 */
export function extractBody(value: RequestContext["error"]): BodyValue {
  if (!isBodyCarrier(value)) return NO_BODY;
  if (isFunction(value.getBody)) {
    try {
      return parseBody(value.getBody());
    } catch {
      return NO_BODY;
    }
  }
  return parseBody(value.body);
}

export function extractContentType(value: HTTPResult): string | undefined {
  try {
    return value.getContentType();
  } catch {
    return undefined;
  }
}

export function extractHeaders(value: HTTPResult): Record<string, string> {
  try {
    return value.getHeaders();
  } catch {
    return {};
  }
}
