import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { HTTPResult } from "@antelopejs/interface-api";
import { RequestLogCapture } from "@/services/request-log/capture";

/** Has the capture log a GET to `path` answered with `status`, as the API does. */
export function answered(path: string, status: number): void {
  const request = new IncomingMessage(new Socket());
  request.method = "GET";
  new RequestLogCapture().capture({
    rawRequest: request,
    rawResponse: new ServerResponse(request),
    url: new URL(path, "http://localhost"),
    routeParameters: {},
    response: new HTTPResult(status),
  });
}
