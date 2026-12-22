import {
  type IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import { Socket } from "node:net";
import { HTTPResult, type RequestContext } from "@antelopejs/interface-api";
import { RequestLogCapture } from "@/services/request-log/capture";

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

/**
 * Has the capture time and log a GET a route handler answered with 200, sent
 * with `headers`. Its body is only read once `body` settles.
 */
export function handled(
  path: string,
  {
    headers = {},
    body,
  }: { headers?: IncomingHttpHeaders; body?: Promise<Buffer> } = {},
): void {
  const context = { ...exchange(path, 200), body };
  Object.assign(context.rawRequest.headers, headers);
  const capture = new RequestLogCapture();
  capture.start(context);
  capture.capture(context);
}
