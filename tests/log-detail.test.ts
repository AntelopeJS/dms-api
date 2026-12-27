import { ImplementInterface } from "@antelopejs/interface-core";
import { GetApiBaseUrl } from "@antelopejs/interface-dms/api-base-url";
import { User } from "@antelopejs/interface-dms/auth/db";
import { beforeAll, describe, expect, it } from "vitest";
import { PSEUDONYMISED } from "@/db/models/request_log.erasure";
import { LogsController } from "@/routes/logs";
import { serveEvents } from "./helpers/events";

ImplementInterface(
  { GetApiBaseUrl },
  { GetApiBaseUrl: () => Promise.resolve("http://localhost") },
);

beforeAll(() =>
  serveEvents([
    {
      _id: "r1",
      timestamp: new Date("2026-10-19T10:00:00Z"),
      method: "GET",
      uri: "/api/orders/:id",
      rawPath: "/api/orders/42",
      statusCode: 200,
    },
    {
      _id: "erased",
      timestamp: new Date("2026-10-19T10:01:00Z"),
      method: "POST",
      uri: "/api/members/:id",
      rawPath: "/api/members/:id",
      statusCode: 200,
      ...PSEUDONYMISED,
    },
    {
      _id: "no-message",
      timestamp: new Date("2026-10-19T10:02:00Z"),
      method: "GET",
      uri: "/api/orders",
      rawPath: "/api/orders",
      statusCode: 500,
      error: { message: "", stack: "Error\n    at list" },
    },
    {
      _id: "unmatched",
      timestamp: new Date("2026-10-19T10:03:00Z"),
      method: "GET",
      uri: "/wp-login.php",
      rawPath: "/wp-login.php",
      statusCode: 404,
    },
  ]),
);

const open = (id: string) =>
  new LogsController().getLog(Object.assign(new User(), { _id: "user-1" }), id);

describe("a request opened by its id", () => {
  it("holds the path the panel's title reads, as a listed row does", async () => {
    expect(await open("r1")).toMatchObject({
      method: "GET",
      path: "/api/orders/42",
      rawPath: "/api/orders/42",
    });
  });

  it("leads to the other requests of its path when no route answers it", async () => {
    const { links } = await open("unmatched");
    expect(links).toMatchObject({ route: null, sameRoute: null });
    expect(links.samePath).toContain("path=%2Fwp-login.php");
  });

  it("holds no error once erased with a member, and keeps one without a message", async () => {
    expect((await open("erased")).error).toBeNull();
    expect((await open("no-message")).error).toMatchObject({
      stack: "Error\n    at list",
    });
  });
});
