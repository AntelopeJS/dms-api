import { Logging } from "@antelopejs/interface-core/logging";
import { requestLogs } from "@/db";
import { LATE_LOG_MS } from "@/types";

/** The second passes still to run, each run early by {@link finishErasures}. */
const latePasses = new Map<NodeJS.Timeout, () => Promise<void>>();

/**
 * Pseudonymises the request logs of a deleted member, keeping the rows. A
 * request logged moments before, or the deletion itself, may not be readable
 * yet, so the last ones are gone through again once they are.
 */
export async function eraseMember(
  userId: string,
  email: string,
): Promise<void> {
  const since = new Date(Date.now() - LATE_LOG_MS);
  await requestLogs.pseudonymiseMember(userId, email);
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

/** Runs the second passes now: the module stops before their time. */
export async function finishErasures(): Promise<void> {
  for (const [timer, latePass] of latePasses) {
    clearTimeout(timer);
    await latePass();
  }
}
