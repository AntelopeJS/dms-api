import { ImplementInterface } from "@antelopejs/interface-core";
import { RunQuery } from "@antelopejs/interface-database/query";
import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import { expect, it } from "vitest";
import { onUserDeleted } from "@/index";
import { SCHEMA_NAME } from "@/types";

type Stages = Parameters<typeof RunQuery>[0];

it("erases what identifies a deleted member from the rows that mention them, and keeps the rows", async () => {
  const runs: Stages[] = [];
  ImplementInterface(
    { RunQuery },
    {
      RunQuery: (stages: Stages) => {
        runs.push(stages);
        return Promise.resolve(2);
      },
    },
  );
  await RegisterSchema(SCHEMA_NAME);

  await onUserDeleted({
    userId: "user-42",
    email: "jane@example.com",
    tenantIds: [],
    reason: "self",
  });

  const names = runs.flatMap((stages) => stages.map((stage) => stage.stage));
  expect(names).toContain("filter");
  expect(names).toContain("update");
  expect(names).not.toContain("delete");
  const text = JSON.stringify(runs);
  expect(text).toContain("user-42");
  expect(text).toContain("jane@example\\\\.com");
});
