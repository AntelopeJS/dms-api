import { getBaseConfig } from "../../config";

const LOGS_WITH_BODIES_PER_PAGE = 1000;
const BODIES_PER_PAGE_BYTES = 134_217_728;

/** What replaces a path that names the member. */
export const PSEUDONYMISED_PATH = "[pseudonymised]";

/** What replaces the fields that may identify a deleted member. */
export const PSEUDONYMISED = {
  ip: "",
  userAgent: "",
  requestId: "",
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

/** Whole logs read at a time: fewer where their two bodies may be large. */
export function logsPerPage(): number {
  const bodies = 2 * getBaseConfig().requestLogMaxBodySize;
  return Math.min(
    LOGS_WITH_BODIES_PER_PAGE,
    Math.floor(BODIES_PER_PAGE_BYTES / bodies),
  );
}
