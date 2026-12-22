import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type MemberErasure, MemberErasureModel, requestLogs } from "@/db";
import { LATE_LOG_MS } from "@/types";

const latePasses = new Map<NodeJS.Timeout, () => Promise<void>>();

/**
 * Pseudonymises the request logs of a recorded member, keeping the rows. A
 * request logged moments before, or the deletion itself, may not be readable
 * yet, so the last ones are gone through again once they are.
 */
async function finishErasure({
  _id: userId,
  email,
}: Pick<MemberErasure, "_id" | "email">): Promise<void> {
  const since = new Date(Date.now() - LATE_LOG_MS);
  await requestLogs.pseudonymiseMember(userId, email);
  await GetModel(MemberErasureModel).delete(userId);
  const timer = setTimeout(() => {
    void latePass();
  }, LATE_LOG_MS).unref();
  const latePass = async () => {
    latePasses.delete(timer);
    try {
      await requestLogs.pseudonymiseMember(userId, email, since);
    } catch (err) {
      Logging.Error("[dms-api] late erasure of a deleted member failed:", err);
    }
  };
  latePasses.set(timer, latePass);
}

/**
 * Pseudonymises the request logs of a deleted member. It reads every stored
 * log, minutes when there are millions, so the member is recorded first: the
 * next start takes up what a stop or an error cut.
 */
export async function eraseMember(
  userId: string,
  email: string,
): Promise<void> {
  const erasure = { _id: userId, email };
  await GetModel(MemberErasureModel).insert(erasure);
  await finishErasure(erasure);
}

/** Finishes the erasures still recorded, which a stop or an error cut. */
export async function resumeErasures(): Promise<void> {
  try {
    for (const erasure of await GetModel(MemberErasureModel).getAll()) {
      await finishErasure(erasure);
    }
  } catch (err) {
    Logging.Error("[dms-api] resuming a member's erasure failed:", err);
  }
}

/** Runs the second passes now: the module stops before their time. */
export async function finishErasures(): Promise<void> {
  for (const [timer, latePass] of latePasses) {
    clearTimeout(timer);
    await latePass();
  }
}
