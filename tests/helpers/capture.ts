import {
  type IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import { Socket } from "node:net";
import {
  HTTPResult,
  type RegisteredRouteHandler,
  type RequestContext,
} from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type ClientAddressSource,
  ResolveClientIp,
} from "@antelopejs/interface-dms/client-ip";
import { RequestLogCapture } from "@/services/request-log/capture";

/** Answers the client address of each request with `resolve`, for the DMS. */
export function serveClientIp(
  resolve: (source: ClientAddressSource) => string,
): void {
  ImplementInterface(
    { ResolveClientIp },
    { ResolveClientIp: (source: ClientAddressSource) => resolve(source) },
  );
}

serveClientIp(({ socketAddress }) => socketAddress ?? "");

/** A GET to `path` answered with `status`, as the API hands it to its middlewares. */
function exchange(path: string, status: number): RequestContext {
  const request = new IncomingMessage(new Socket());
  request.method = "GET";
  return {
    rawRequest: request,
    rawResponse: new ServerResponse(request),
    url: new URL(path, "http://localhost"),
    routeParameters: {},
    response: new HTTPResult(status),
  };
}

/** Has the capture log a GET to `path` answered with `status`, as the API does. */
export function answered(path: string, status: number): void {
  new RequestLogCapture().capture(exchange(path, status));
}

/** The copy of `response` the API hands its monitors: the stream is not on it. */
function monitorCopy(response: HTTPResult): HTTPResult {
  const copy = new HTTPResult(
    response.getStatus(),
    response.getBody(),
    response.getContentType(),
  );
  for (const [name, value] of Object.entries(response.getHeaders())) {
    copy.addHeader(name, value);
  }
  return copy;
}

interface Sent {
  headers?: IncomingHttpHeaders;
  body?: Promise<Buffer>;
  /** The route the API selected for the request. */
  matchedRoute?: RegisteredRouteHandler;
  /** What its handler threw. */
  error?: Error;
}

/**
 * Has the capture time a GET a route handler received, sent with `headers`.
 * The function returned has it log the answer, 200 by default, handing it a
 * copy of the context and of its response as the API does. Its body is only read once `body`
 * settles.
 */
export function received(
  path: string,
  { headers = {}, body, matchedRoute, error }: Sent = {},
): (response?: HTTPResult) => void {
  const context = { ...exchange(path, 200), body, matchedRoute, error };
  Object.assign(context.rawRequest.headers, headers);
  const capture = new RequestLogCapture();
  capture.start(context);
  return (response = context.response) => {
    context.response = response;
    capture.capture({ ...context, response: monitorCopy(response) });
  };
}

/** {@link received}, answered at once. */
export function handled(path: string, sent?: Sent): void {
  received(path, sent)();
}
