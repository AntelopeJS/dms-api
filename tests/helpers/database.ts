import { ImplementInterface } from "@antelopejs/interface-core";
import { RunQuery } from "@antelopejs/interface-database/query";
import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import { z } from "zod";
import { SCHEMA_NAME } from "@/types";

type Stages = Parameters<typeof RunQuery>[0];

const rowSchema = z.looseObject({ _id: z.string() });

/**
 * Binds the module's schema and serves its table `name` in memory through the
 * database interface. It takes an insert, a read of the whole table and a
 * delete by id, and refuses every other query. Returns the rows it holds.
 */
export async function serveTable(
  name: string,
): Promise<ReadonlyMap<string, object>> {
  const rows = new Map<string, z.infer<typeof rowSchema>>();
  const answer = (stages: Stages) => {
    const [, , table, ...rest] = stages;
    const known = table?.stage === "table" && table.options?.id === name;
    const asked = known ? rest.map(({ stage }) => stage).join(".") : undefined;
    if (asked === "") return structuredClone([...rows.values()]);
    if (asked === "insert") {
      const row = rowSchema.parse(rest[0]?.args[0]);
      rows.set(row._id, row);
      return [row._id];
    }
    if (asked === "get.delete") {
      return Number(rows.delete(z.string().parse(rest[0]?.args[0])));
    }
    throw new Error(`The test database answers no ${JSON.stringify(stages)}`);
  };
  ImplementInterface(
    { RunQuery },
    { RunQuery: (stages: Stages) => Promise.resolve(answer(stages)) },
  );
  await RegisterSchema(SCHEMA_NAME);
  return rows;
}
