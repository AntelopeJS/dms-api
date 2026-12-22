import {
  Field,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { ExcludeFromAuditTrail } from "@antelopejs/interface-dms/audit-trail";
import { SCHEMA_NAME } from "../../types/constants";

export const memberErasuresTableName = "member_erasures";

/**
 * A deleted member the request logs may still name, under their user id. The
 * row goes 30 seconds after the logs are pseudonymised: a stop or a failure
 * before that leaves it, and the work is taken up again from it.
 */
@ExcludeFromAuditTrail()
@RegisterTable(memberErasuresTableName, SCHEMA_NAME)
export class MemberErasure extends Table {
  @Field("string")
  declare email: string;

  @Field("date")
  declare deletedAt: Date;
}
