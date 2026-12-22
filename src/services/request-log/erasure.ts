import { Logging } from "@antelopejs/interface-core/logging";
import { IsDuplicateKeyError } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type DeletedMember, MemberErasureModel, requestLogs } from "@/db";
import { LATE_LOG_MS, MS_PER_HOUR } from "@/types";

const FAILURE = "[dms-api] a member's erasure failed, next try in an hour:";

/** The members whose logs this instance goes through, by user id. */
const underway = new Set<string>();
const secondPasses = new Set<NodeJS.Timeout>();
let retry: NodeJS.Timeout | undefined;

/** Goes through the last logs again, then forgets the member. */
async function endErasure(member: DeletedMember, since: Date): Promise<void> {
  try {
    await requestLogs.pseudonymiseMember(member, since);
    await GetModel(MemberErasureModel).delete(member._id);
  } catch (err) {
    Logging.Error(FAILURE, err);
  } finally {
    underway.delete(member._id);
  }
}

/**
 * Pseudonymises the request logs of a recorded member, keeping the rows. A
 * request logged moments before, or the deletion itself, may not be readable
 * yet, so the last ones are gone through again once they are. The member stays
 * recorded until then, and after a failure, which is logged.
 */
async function erase(member: DeletedMember): Promise<void> {
  if (underway.has(member._id)) return;
  underway.add(member._id);
  const since = new Date(Date.now() - LATE_LOG_MS);
  try {
    await requestLogs.pseudonymiseMember(member);
  } catch (err) {
    underway.delete(member._id);
    Logging.Error(FAILURE, err);
    return;
  }
  const secondPass = setTimeout(() => {
    secondPasses.delete(secondPass);
    void endErasure(member, since);
  }, LATE_LOG_MS).unref();
  secondPasses.add(secondPass);
}

async function firstRecordOf(member: DeletedMember): Promise<DeletedMember> {
  const erasures = GetModel(MemberErasureModel);
  try {
    await erasures.insert(member);
    return member;
  } catch (err) {
    if (!IsDuplicateKeyError(err)) throw err;
    return (await erasures.get(member._id)) ?? member;
  }
}

/**
 * Pseudonymises the request logs of a deleted member. It reads every stored
 * log, minutes when there are millions, so the member is recorded first: what
 * a stop or an error cuts is taken up again (see {@link startErasures}).
 *
 * It rejects only when the database refuses the record: call it again then. Once
 * the member is recorded, it resolves even when the erasure failed, because a
 * caller that tried again too would have every log read twice for one failure.
 */
export async function eraseMember(member: DeletedMember): Promise<void> {
  await erase(await firstRecordOf(member));
}

async function resumeErasures(): Promise<void> {
  try {
    const members = await GetModel(MemberErasureModel).getAll();
    for (const member of members) await erase(member);
  } catch (err) {
    Logging.Error(FAILURE, err);
  }
}

/**
 * Takes up the recorded erasures now and every hour. Instances that take up
 * the same one repeat each other's work, which changes nothing twice.
 */
export function startErasures(): void {
  void resumeErasures();
  retry = setInterval(() => {
    void resumeErasures();
  }, MS_PER_HOUR).unref();
}

/** Leaves the erasures under way recorded, for the next start. */
export function stopErasures(): void {
  clearInterval(retry);
  for (const secondPass of secondPasses) clearTimeout(secondPass);
  secondPasses.clear();
  underway.clear();
}
