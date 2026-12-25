import { getBaseConfig } from "../../config";
import type { MemberErasure } from "../tables/member_erasures.table";
import {
  type RequestLog,
  sourceUserOf,
  unmatchedUri,
} from "../tables/request_log.table";
import { mentions } from "./request_log.search";

const LOGS_WITH_BODIES_PER_PAGE = 1000;
const BODIES_PER_PAGE_BYTES = 134_217_728;

export type DeletedMember = Pick<MemberErasure, "_id" | "email" | "deletedAt">;

/** What replaces a path that names the member. */
const PSEUDONYMISED_PATH = "[pseudonymised]";

/** What replaces the fields that may identify a deleted member. */
export const PSEUDONYMISED = {
  ip: "",
  userAgent: "",
  requestId: "",
  sourceUser: "",
  requestHeaders: {},
  query: {},
  pathParams: {},
  requestBody: "",
  requestBodyOmitted: "pseudonymised",
  responseHeaders: {},
  responseBody: "",
  responseBodyOmitted: "pseudonymised",
  error: { message: "" },
} as const;

function startedBefore(
  { timestamp, responseTimeMs }: RequestLog,
  date: Date,
): boolean {
  return timestamp.getTime() - (responseTimeMs ?? 0) <= date.getTime();
}

function namesOf({ _id: userId, email }: DeletedMember): string[] {
  return [userId, email].filter((name) => name !== "");
}

/**
 * Whether a request mentions a deleted member by their id or their email,
 * anywhere in what is stored, percent-encoded or not, or their Tester sent it. The email no longer
 * counts in a request that started after the deletion: a new account may use
 * it. The deletion's own request started before, whenever it was answered.
 */
export function mentionsMember(
  log: RequestLog,
  member: DeletedMember,
): boolean {
  const known = startedBefore(log, member.deletedAt)
    ? member
    : { ...member, email: "" };
  return (
    log.sourceUser === sourceUserOf(member._id) ||
    mentions(JSON.stringify(log), namesOf(known))
  );
}

/**
 * The path a pseudonymised request keeps: its route, {@link PSEUDONYMISED_PATH}
 * when that names the member, or null to leave the path of no route as it is.
 */
export function pathWithoutMember(
  { uri, rawPath }: RequestLog,
  member: DeletedMember,
): string | null {
  const route = uri === unmatchedUri(rawPath) ? null : uri;
  return mentions(route ?? rawPath, namesOf(member))
    ? PSEUDONYMISED_PATH
    : route;
}

/** What a pseudonymised request changes, `path` being its {@link pathWithoutMember}. */
export function pseudonymisedFields(path: string | null) {
  return {
    ...PSEUDONYMISED,
    ...(path !== null && { rawPath: path }),
    ...(path === PSEUDONYMISED_PATH && { uri: path }),
  };
}

/** `log`, pseudonymised when it mentions the member (see {@link mentionsMember}). */
export function withoutMember(
  log: RequestLog,
  member: DeletedMember,
): RequestLog {
  if (!mentionsMember(log, member)) return log;
  const fields = pseudonymisedFields(pathWithoutMember(log, member));
  return Object.assign({}, log, fields);
}

/** Whole logs read at a time: fewer where their two bodies may be large. */
export function logsPerPage(): number {
  const bodies = 2 * getBaseConfig().requestLogMaxBodySize;
  return Math.min(
    LOGS_WITH_BODIES_PER_PAGE,
    Math.floor(BODIES_PER_PAGE_BYTES / bodies),
  );
}
