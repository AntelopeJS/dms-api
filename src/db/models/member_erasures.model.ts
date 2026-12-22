import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  MemberErasure,
  memberErasuresTableName,
} from "../tables/member_erasures.table";

export class MemberErasureModel extends BasicDataModel(
  MemberErasure,
  memberErasuresTableName,
) {}
