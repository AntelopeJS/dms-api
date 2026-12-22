import {
  Field,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { ExcludeFromAuditTrail } from "@antelopejs/interface-dms/audit-trail";
import { SCHEMA_NAME } from "../../types/constants";

export const memberErasuresTableName = "member_erasures";

/**
 * A deleted member the request logs may still name, under their user id: kept
 * until the logs are pseudonymised, so that a restart in between finishes it.
 */
@ExcludeFromAuditTrail()
@RegisterTable(memberErasuresTableName, SCHEMA_NAME)
export class MemberErasure extends Table {
  @Field("string")
  declare email: string;
}
