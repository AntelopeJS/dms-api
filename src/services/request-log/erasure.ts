import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type MemberErasure, MemberErasureModel, requestLogs } from "@/db";
import { LATE_LOG_MS, MS_PER_HOUR } from "@/types";

const FAILURE = "[dms-api] a member's erasure failed, next try in an hour:";

type RecordedMember = Pick<MemberErasure, "_id" | "email">;

/** The members whose logs this instance goes through, by user id. */
const underway = new Set<string>();
const secondPasses = new Set<NodeJS.Timeout>();
let retry: NodeJS.Timeout | undefined;

/** Goes through the last logs again, then forgets the member. */
async function endErasure(
  { _id: userId, email }: RecordedMember,
  since: Date,
): Promise<void> {
  try {
    await requestLogs.pseudonymiseMember(userId, email, since);
    await GetModel(MemberErasureModel).delete(userId);
  } catch (err) {
    Logging.Error(FAILURE, err);
  } finally {
    underway.delete(userId);
  }
}

/**
 * Pseudonymises the request logs of a recorded member, keeping the rows. A
 * request logged moments before, or the deletion itself, may not be readable
 * yet, so the last ones are gone through again once they are. The member stays
 * recorded until then.
 */
async function erase(member: RecordedMember): Promise<void> {
  if (underway.has(member._id)) return;
  underway.add(member._id);
  const since = new Date(Date.now() - LATE_LOG_MS);
  try {
    await requestLogs.pseudonymiseMember(member._id, member.email);
  } catch (err) {
    underway.delete(member._id);
    throw err;
  }
  const secondPass = setTimeout(() => {
    secondPasses.delete(secondPass);
    void endErasure(member, since);
  }, LATE_LOG_MS).unref();
  secondPasses.add(secondPass);
}

/**
 * Pseudonymises the request logs of a deleted member. It reads every stored
 * log, minutes when there are millions, so the member is recorded first: what
 * a stop or an error cuts is taken up again (see {@link startErasures}).
 */
export async function eraseMember(
  userId: string,
  email: string,
): Promise<void> {
  const member = { _id: userId, email };
  await GetModel(MemberErasureModel).insert(member);
  await erase(member);
}

async function retryErasure(member: RecordedMember): Promise<void> {
  try {
    await erase(member);
  } catch (err) {
    Logging.Error(FAILURE, err);
  }
}

async function resumeErasures(): Promise<void> {
  try {
    const members = await GetModel(MemberErasureModel).getAll();
    for (const member of members) await retryErasure(member);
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
