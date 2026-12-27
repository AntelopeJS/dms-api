import {
  CreationTime,
  Field,
  Index,
  RegisterTable,
  Table,
  UpdateTime,
} from "@antelopejs/interface-database-decorators";
import { ExcludeFromAuditTrail } from "@antelopejs/interface-dms/audit-trail";
import { SCHEMA_NAME } from "../../types/constants";

export const routesTableName = "routes";

/**
 * Every route an instance has registered, as the module last saw it: a row
 * outlives the registration of its route. The first page opened
 * after a deploy may write them: that is no act of the member who opened it.
 */
@ExcludeFromAuditTrail()
@RegisterTable(routesTableName, SCHEMA_NAME)
export class Route extends Table {
  @Field("string")
  declare uri: string;

  @Field("string")
  declare method: string;

  /** Antelope module that registered the route; null when unresolvable. */
  @Field("string")
  declare module: string | null;

  /** True when the registering module is loaded from the local project (source.type === "local"). */
  @Field("boolean")
  declare own: boolean;

  @CreationTime()
  @Index()
  @Field("date")
  declare createdAt: Date;

  @UpdateTime()
  @Index()
  @Field("date")
  declare updatedAt: Date;
}
