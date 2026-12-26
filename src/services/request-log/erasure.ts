import { Logging } from "@antelopejs/interface-core/logging";
import { IsDuplicateKeyError } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  PublishMessage,
  SubscribeMessage,
} from "@antelopejs/interface-dms/realtime";
import {
  type DeletedMember,
  MemberErasureModel,
  requestLogs,
  withoutMember,
} from "@/db";
import type { RequestLog } from "@/db/tables/request_log.table";
import { INSTANCE_SYNC_MS, LATE_LOG_MS, MS_PER_HOUR } from "@/types";
import { clearAggregateCache } from "../aggregate-cache";
import { logBackgroundFailure } from "../background";
import { forgetRecentScan } from "../traffic-samples";

const FAILURE = "[dms-api] a member's erasure failed, next try in an hour:";

/** Told to every instance once stored logs were pseudonymised, naming nobody. */
const PSEUDONYMISED_TOPIC = "api:monitor:pseudonymised";

/** The members whose logs this instance goes through, by user id. */
const underway = new Set<string>();
const secondPasses = new Set<NodeJS.Timeout>();
let retry: NodeJS.Timeout | undefined;
let stopListening: (() => void) | undefined;
let watch: NodeJS.Timeout | undefined;
/** The members last seen recorded, or null when the records could not be read. */
let recorded: ReadonlySet<string> | null = new Set();

/**
 * A place in the list of the erasures this instance began. A request holds the
 * one of its start, so an erased member stays in memory only while a request
 * older than the erasure is being answered.
 */
export interface ErasureMark {
  next?: { member: DeletedMember; mark: ErasureMark };
}

let lastMark: ErasureMark = {};

/** Where the list ends now, for {@link withoutMembersErasedSince}. */
export function markErasures(): ErasureMark {
  return lastMark;
}

/**
 * The log of a request without the members erased since `mark`. A request may
 * be answered long after the stored logs were gone through, the one that
 * deleted the member first, so its log is pseudonymised before it is stored.
 */
export function withoutMembersErasedSince(
  mark: ErasureMark | undefined,
  log: RequestLog,
): RequestLog {
  let result = log;
  for (let next = mark?.next; next; next = next.mark.next) {
    result = withoutMember(result, next.member);
  }
  return result;
}

/** Drops the logs this instance keeps in memory: the next read finds them as stored. */
function forgetLogs(): void {
  forgetRecentScan();
  clearAggregateCache();
}

/** Pseudonymises the stored logs, then has every instance drop those it read. */
async function pseudonymise(member: DeletedMember, since?: Date) {
  await requestLogs.pseudonymiseMember(member, since);
  forgetLogs();
  void PublishMessage(PSEUDONYMISED_TOPIC, "pseudonymised").catch(
    (err: unknown) => {
      Logging.Error("[dms-api] telling the other instances failed:", err);
    },
  );
}

/** Goes through the last logs again, then forgets the member. */
async function endErasure(member: DeletedMember, since: Date): Promise<void> {
  try {
    await pseudonymise(member, since);
    await GetModel(MemberErasureModel).delete(member._id);
  } catch (err) {
    logBackgroundFailure(FAILURE, err);
  } finally {
    underway.delete(member._id);
  }
}

/**
 * Pseudonymises the request logs of a recorded member, keeping the rows. A
 * request logged moments before may not be readable yet, so the last ones are
 * gone through again once they are. The member stays recorded until then, and
 * after a failure, which is logged. The requests still being answered are
 * pseudonymised when they are logged (see {@link withoutMembersErasedSince}).
 */
async function erase(member: DeletedMember): Promise<void> {
  if (underway.has(member._id)) return;
  underway.add(member._id);
  const mark: ErasureMark = {};
  lastMark.next = { member, mark };
  lastMark = mark;
  const since = new Date(Date.now() - LATE_LOG_MS);
  try {
    await pseudonymise(member);
  } catch (err) {
    underway.delete(member._id);
    logBackgroundFailure(FAILURE, err);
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
    logBackgroundFailure(FAILURE, err);
  }
}

/**
 * Drops the logs in memory once an erasure is no longer recorded, so its logs
 * are all rewritten, whichever instance did it and whether or not its message
 * came. A record outlives several of these reads; one may have come and gone
 * while they failed, so the first that works again drops the logs too.
 */
async function forgetEndedErasures(): Promise<void> {
  try {
    const members = await GetModel(MemberErasureModel).getAll();
    const now = new Set(members.map(({ _id }) => _id));
    const ended = !recorded || [...recorded].some((id) => !now.has(id));
    recorded = now;
    if (ended) forgetLogs();
  } catch (err) {
    recorded = null;
    logBackgroundFailure(
      "[dms-api] reading the erasures under way failed:",
      err,
    );
  }
}

/**
 * Takes up the recorded erasures now and every hour. Instances that take up
 * the same one repeat each other's work, which changes nothing twice. The logs
 * another instance pseudonymised are dropped from the memory of this one, at
 * its message or, when that is lost, once the erasure ends.
 */
export function startErasures(): void {
  stopListening = SubscribeMessage(PSEUDONYMISED_TOPIC, forgetLogs);
  void resumeErasures();
  retry = setInterval(() => {
    void resumeErasures();
  }, MS_PER_HOUR).unref();
  watch = setInterval(() => {
    void forgetEndedErasures();
  }, INSTANCE_SYNC_MS).unref();
}

/** Leaves the erasures under way recorded, for the next start. */
export function stopErasures(): void {
  stopListening?.();
  clearInterval(retry);
  clearInterval(watch);
  for (const secondPass of secondPasses) clearTimeout(secondPass);
  secondPasses.clear();
  underway.clear();
}
