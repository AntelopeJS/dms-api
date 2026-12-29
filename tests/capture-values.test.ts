import { HTTPResult } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import { Logging } from "@antelopejs/interface-core/logging";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getConfig, setConfig } from "@/config";
import { construct } from "@/index";
import { drainCaptures } from "@/services/request-log/capture";
import { isSensitiveHeader } from "@/services/request-log/redaction";
import { getEffectiveSettings } from "@/services/settings";
import {
  editableValues,
  toSettingsUpdate,
  validateSettings,
} from "@/services/settings-form";
import { received, serveClientIp } from "./helpers/capture";
import { serveEvents } from "./helpers/events";
import {
  registeredRoute,
  registerRoutes,
  routeHandler,
  unregisterRoutes,
} from "./helpers/routes";

const SECRET = "s3cr3t-value";
const CARD = "4111111111111111";
const PROFILE = {
  automationCredentials: {
    ops: { headers: { "X-Access-Key": SECRET, Accept: "application/json" } },
  },
};

beforeEach(() => {
  ImplementInterface(
    { AddFrontendModule },
    { AddFrontendModule: () => Promise.resolve() },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  setConfig();
  unregisterRoutes();
});

/** The log of a request to `path`, which the API answered with the route `location`. */
async function storedFor(
  location: string | undefined,
  path: string,
  headers: Record<string, string> = {},
  response = new HTTPResult(200),
) {
  const stored = serveEvents();
  const [id] = location ? registerRoutes(routeHandler("get", location)) : [];
  const matchedRoute = id ? registeredRoute(id) : undefined;
  received(path, { headers, matchedRoute })(response);
  await drainCaptures();
  return stored[0];
}

it("stores no header a credential profile sends, but those of the default list", async () => {
  setConfig({
    ...PROFILE,
    requestLogCaptureHeaders: ["x-access-key", "accept", "x-tenant"],
  });
  const log = await storedFor("/reset/:token", "/reset/1", {
    "x-access-key": SECRET,
    accept: "application/json",
    "x-tenant": "acme",
  });
  expect(log).toMatchObject({
    requestHeaders: { accept: "application/json", "x-tenant": "acme" },
    redactions: { headers: ["x-access-key"] },
  });
  expect(JSON.stringify(log)).not.toContain(SECRET);
});

it("says a streamed response was streamed, not empty, and invents no length", async () => {
  setConfig({ requestLogCaptureHeaders: ["content-type", "content-length"] });
  const response = new HTTPResult();
  response.getWriteStream("text/event-stream").end("data: 1\n\n");
  expect(await storedFor("/feed", "/feed", {}, response)).toMatchObject({
    responseHeaders: { "content-type": "text/event-stream" },
    responseBodyOmitted: "streamed",
  });
  const empty = await storedFor("/none", "/none", {}, new HTTPResult());
  expect(empty).toMatchObject({
    responseHeaders: { "content-type": "text/plain", "content-length": "0" },
    responseBodyOmitted: "empty",
  });
});

it("refuses to capture a header a credential profile sends, in the settings", () => {
  setConfig(PROFILE);
  expect(
    validateSettings(
      { requestLogCaptureHeaders: ["accept", "X-Access-Key"] },
      isSensitiveHeader,
    ),
  ).toMatchObject({ ok: false, error: { values: ["x-access-key"] } });
});

it("starts without the credential headers it is set to capture, named in one warning", async () => {
  const warn = vi.spyOn(Logging, "Warn").mockReturnValue();
  await construct({
    ...PROFILE,
    requestLogCaptureHeaders: [
      "X-Tenant",
      " X-Access-Key",
      "authorization",
      "x-access-key",
      "accept",
    ],
  });
  expect(warn.mock.calls).toEqual([
    [
      expect.stringMatching(
        /requestLogCaptureHeaders.*: x-access-key, authorization$/,
      ),
    ],
  ]);
  expect(getConfig().requestLogCaptureHeaders).toEqual(["x-tenant", "accept"]);

  const log = await storedFor("/reset/:token", "/reset/1", {
    "x-access-key": SECRET,
    authorization: `Bearer ${SECRET}`,
    accept: "application/json",
    "x-tenant": "acme",
  });
  expect(log.requestHeaders).toEqual({
    accept: "application/json",
    "x-tenant": "acme",
  });
  expect(JSON.stringify(log)).not.toContain(SECRET);
});

it("captures a header the configuration names with spaces around it", async () => {
  await construct({ requestLogCaptureHeaders: [" X-Tenant "] });
  const log = await storedFor("/orders", "/orders", { "x-tenant": "acme" });
  expect(log.requestHeaders).toEqual({ "x-tenant": "acme" });
});

it("keeps reading the header list from the configuration after another setting is saved", async () => {
  await construct({ requestLogCaptureHeaders: ["X-Tenant", "Accept "] });
  const saved = validateSettings(
    { ...editableValues(getEffectiveSettings()), scope: "all" },
    isSensitiveHeader,
  );
  if (!saved.ok) throw new Error("the form refused what it shows");
  expect(toSettingsUpdate(saved.data).requestLogCaptureHeaders).toBeNull();
});

it("starts without a warning when no captured header carries a credential", async () => {
  const warn = vi.spyOn(Logging, "Warn").mockReturnValue();
  await construct({ ...PROFILE, requestLogCaptureHeaders: ["accept"] });
  expect(warn).not.toHaveBeenCalled();
});

it("redacts the parameters of the links in the headers it keeps", async () => {
  setConfig({ requestLogCaptureHeaders: ["referer", "location", "accept"] });
  const response = new HTTPResult(302);
  response.addHeader(
    "Location",
    `/home?tab=2&access%5Ftoken=${SECRET}#id_token=${SECRET}&page=1`,
  );
  const log = await storedFor(
    "/reset/:token",
    "/reset/1",
    {
      referer: `https://shop.example/reset?step=2&token=${SECRET}&card=${CARD}`,
      accept: "text/html;q=0.9",
    },
    response,
  );
  expect(log).toMatchObject({
    requestHeaders: {
      referer:
        "https://shop.example/reset?step=2&token=[REDACTED]&card=[REDACTED]",
      accept: "text/html;q=0.9",
    },
    responseHeaders: {
      location:
        "/home?tab=2&access%5Ftoken=[REDACTED]#id_token=[REDACTED]&page=1",
    },
  });
});

it("reads the parameter names of a captured link as a server does, a malformed escape included", async () => {
  const log = await storedFor("/cb", "/cb", {
    referer: `https://app.example/cb?%70assword%=${SECRET}&%FFaccess_token=${SECRET}&100%=yes#%74oken%2=${SECRET}`,
  });
  expect(log).toMatchObject({
    requestHeaders: {
      referer:
        "https://app.example/cb?%70assword%=[REDACTED]&%FFaccess_token=[REDACTED]&100%=yes#%74oken%2=[REDACTED]",
    },
  });
});

it("redacts the path parameters named like a secret, in the path too", async () => {
  const log = await storedFor("/reset/:token", `/reset//${SECRET}/`);
  expect(log).toMatchObject({
    uri: "/reset/:token",
    rawPath: "/reset//[REDACTED]/",
    pathParams: { token: "[REDACTED]" },
  });
  expect(JSON.stringify(log)).not.toContain(SECRET);
  expect(
    await storedFor("/xtoken/:token/:step", `/xtoken/${SECRET}/last`),
  ).toMatchObject({
    rawPath: "/xtoken/[REDACTED]/last",
  });
});

it("redacts a parameter by name beside a partial or a catch-all one, and keeps theirs", async () => {
  const cases = [
    {
      location: "/files/file-:id/:token",
      path: `/files/file-42/${SECRET}`,
      rawPath: "/files/file-42/[REDACTED]",
      pathParams: { id: "42", token: "[REDACTED]" },
    },
    {
      location: "/shared/:token/::rest",
      path: `/shared/${SECRET}/docs//2026/a.pdf`,
      rawPath: "/shared/[REDACTED]/docs//2026/a.pdf",
      pathParams: { token: "[REDACTED]", rest: "docs/2026/a.pdf" },
    },
    {
      location: "/mail/:list-:pin.:format",
      path: "/mail/news-0042.html",
      rawPath: "/mail/news-[REDACTED].html",
      pathParams: { list: "news", pin: "[REDACTED]", format: "html" },
    },
    {
      location: "/links/::token/open",
      path: `/links/${SECRET}/part-2/open/`,
      rawPath: "/links/[REDACTED]/open/",
      pathParams: { token: "[REDACTED]" },
    },
  ];
  for (const { location, path, ...stored } of cases) {
    expect(await storedFor(location, path)).toMatchObject({
      uri: location,
      ...stored,
    });
  }
});

it("redacts a card number in a path, answered by a route or by none", async () => {
  expect(
    await storedFor("/pay/:number/:step", `/pay/${CARD}/done`),
  ).toMatchObject({
    rawPath: "/pay/[REDACTED]/done",
    pathParams: { number: "[REDACTED]", step: "done" },
  });
  expect(await storedFor(undefined, `/nowhere/${CARD}/`)).toMatchObject({
    uri: "/nowhere/[REDACTED]",
    rawPath: "/nowhere/[REDACTED]/",
  });
});

it("redacts a card number in the error an answer carries, as in its body", async () => {
  const body = { error: `Card ${CARD} was declined` };
  const response = new HTTPResult(402, body, "application/json");
  expect(await storedFor("/pay", "/pay", {}, response)).toMatchObject({
    responseBody: '{"error":"Card [REDACTED] was declined"}',
    error: { message: "Card [REDACTED] was declined" },
  });
});

it("redacts the secrets of the links in the error an answer carries, in its message and its stack", async () => {
  const quoted = `fetch https://ops:${SECRET}@api.example/x?token=${SECRET}&page=2 failed`;
  const redacted =
    "fetch https://ops:[REDACTED]@api.example/x?token=[REDACTED]&page=2 failed";
  const stored = serveEvents();
  received("/pay", { error: new Error(quoted) })();
  await drainCaptures();
  expect(stored[0]).toMatchObject({ error: { message: redacted } });
  expect(stored[0]).toHaveProperty(
    ["error", "stack"],
    expect.stringContaining(redacted),
  );
  expect(JSON.stringify(stored[0])).not.toContain(SECRET);
  const answer = new HTTPResult(502, { error: quoted }, "application/json");
  expect(await storedFor("/pay", "/pay", {}, answer)).toMatchObject({
    responseBody: JSON.stringify({ error: redacted }),
    error: { message: redacted },
  });
});

it("redacts the secrets of an encoded link in a path no route answers", async () => {
  expect(
    await storedFor(undefined, `/go/%2Fcb%3Ftoken%3D${SECRET}`),
  ).toMatchObject({ rawPath: "/go/%2Fcb%3Ftoken%3D[REDACTED]" });
});

it("stores the client address the DMS resolves, not the one the client claims", async () => {
  const claimed = "198.51.100.7, 203.0.113.9";
  serveClientIp(({ forwardedFor }) =>
    forwardedFor === claimed ? "203.0.113.9" : "",
  );
  const sent = { "x-forwarded-for": claimed };
  expect(await storedFor("/reset/:token", "/reset/1", sent)).toMatchObject({
    ip: "203.0.113.9",
  });

  serveClientIp(() => "");
  expect(
    (await storedFor("/reset/:token", "/reset/1", sent)).ip,
  ).toBeUndefined();
});

it("captures HTTPResult headers, content type and JSON-serialised object body", async () => {
  setConfig({
    requestLogCaptureHeaders: ["content-type", "content-length", "x-tenant"],
  });
  const response = new HTTPResult(201, {
    at: new Date(0),
    token: SECRET,
    ok: true,
  });
  response.addHeader("X-Tenant", "acme");
  const log = await storedFor("/orders", "/orders", {}, response);
  expect(log).toMatchObject({
    statusCode: 201,
    responseHeaders: {
      "content-type": "application/json",
      "x-tenant": "acme",
    },
    responseBody:
      '{"at":"1970-01-01T00:00:00.000Z","token":"[REDACTED]","ok":true}',
    redactions: { responseBody: 1 },
  });
});
