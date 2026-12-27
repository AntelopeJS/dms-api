import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { getConfig } from "@/config";
import {
  type RequestLogSource,
  sourceUserOf,
} from "@/db/tables/request_log.table";
import { MS_PER_MINUTE, TESTER_SOURCE_HEADER } from "@/types/constants";

/**
 * How the capture tells the Tester's and the automation procedures' calls
 * apart. A request has a source only when its {@link TESTER_SOURCE_HEADER}
 * holds a token this server signed, for the Tester or for a procedure's
 * `api.call-route`: a client cannot declare itself either to keep its calls
 * out of the statistics and the health.
 *
 * The token is `<source>.<expiry ms>.<user>.<HMAC-SHA256 of the first three
 * parts>`, signed with `testerSourceSecret` (shared by every instance of the
 * API) or, unset, with a key drawn at start. `user` is the {@link sourceUserOf}
 * the Tester's user, who alone reads the call back, and empty for a procedure.
 */
const SOURCES: readonly RequestLogSource[] = ["tester", "automation"];
const TOKEN_SEPARATOR = ".";

/** How long a token is accepted. The Tester asks for one before each call. */
export const TESTER_SOURCE_TOKEN_TTL_MS = 15 * MS_PER_MINUTE;

/** How far the clocks of two instances that share a secret may differ. */
const CLOCK_SKEW_MS = MS_PER_MINUTE;

/** Signs the tokens when no `testerSourceSecret` is configured. */
const startKey = randomBytes(32);

function signingKey(): Buffer | string {
  return getConfig().testerSourceSecret || startKey;
}

function signature(payload: string): Buffer {
  return createHmac("sha256", signingKey()).update(payload).digest();
}

/** What the Tester sends the next calls with. */
export interface TesterSourceToken {
  header: string;
  value: string;
  expiresAt: string;
}

/** Who sent a request a token marks. */
export interface RequestMark {
  source: RequestLogSource;
  /** The `sourceUserOf` the user whose Tester sent it. */
  sourceUser?: string;
}

/** A token marking the next calls as sent by `source`. */
export function issueSourceToken(
  { source, sourceUser = "" }: RequestMark,
  now: Date = new Date(),
): TesterSourceToken {
  const expiresAt = now.getTime() + TESTER_SOURCE_TOKEN_TTL_MS;
  const payload = [source, expiresAt, sourceUser].join(TOKEN_SEPARATOR);
  return {
    header: TESTER_SOURCE_HEADER,
    value: `${payload}${TOKEN_SEPARATOR}${signature(payload).toString("base64url")}`,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export function issueTesterSourceToken(
  userId: string,
  now: Date = new Date(),
): TesterSourceToken {
  const sourceUser = sourceUserOf(userId);
  return issueSourceToken({ source: "tester", sourceUser }, now);
}

/** What a token this server signed says, while it has not expired. */
function markOfToken(value: string, now: Date): RequestMark | undefined {
  const parts = value.split(TOKEN_SEPARATOR);
  if (parts.length !== 4) return undefined;
  const [name, expiry, sourceUser, given] = parts;
  const source = SOURCES.find((each) => each === name);
  if (!source) return undefined;
  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(expiresAt)) return undefined;
  const left = expiresAt - now.getTime();
  if (left <= 0 || left > TESTER_SOURCE_TOKEN_TTL_MS + CLOCK_SKEW_MS) {
    return undefined;
  }
  const signed = Buffer.from(given, "base64url");
  const expected = signature(parts.slice(0, 3).join(TOKEN_SEPARATOR));
  if (signed.length !== expected.length || !timingSafeEqual(signed, expected)) {
    return undefined;
  }
  return sourceUser ? { source, sourceUser } : { source };
}

/** Who sent the request, when it carries a valid token of the Tester's or a procedure's. */
export function requestMark(
  headers: IncomingHttpHeaders,
  now: Date = new Date(),
): RequestMark | undefined {
  const raw = headers[TESTER_SOURCE_HEADER];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return value ? markOfToken(value, now) : undefined;
}
