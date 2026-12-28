import { PublishMessage } from "@antelopejs/interface-dms/realtime";
import { LIVE_REQUESTS_EVENT, LIVE_REQUESTS_TOPIC } from "@/types";
import { FailureLog } from "./background";

/**
 * The live feed of the console: what the capture logged, told to the pages
 * in live mode through the DMS realtime broker. The Mongo of a plain
 * deployment runs without a replica set, so a change feed of the logs table
 * is not an option; the capture knows when it wrote a log, and says so. The
 * log may not be readable yet when the pages read the feed's blocks again: a
 * live page reads them once more by itself (`useLiveLateRead`).
 *
 * One message per logged request: a paused page counts the messages it
 * missed ("40 new · Show"), so a message standing for several requests
 * would under-count them, and a second one over-count them. The DMS gate of a
 * live page (`live: { maxRate }`) keeps a burst from refreshing the blocks more
 * than once per `maxRate`.
 *
 * One logged request, as the feed tells it.
 */
export interface LiveEntry {
  /** Id of the stored request. */
  id: string;
  timestamp: Date;
  statusCode: number;
  /** Sent from the console's Tester: told apart, like the statistics do. */
  tester: boolean;
}

export const feedFailures = new FailureLog(
  "[dms-api] live feed publish failed:",
);

/** Tells the live pages about a request the capture just logged. */
export function recordLiveRequest(entry: LiveEntry): void {
  void PublishMessage(LIVE_REQUESTS_TOPIC, LIVE_REQUESTS_EVENT, {
    payload: {
      ids: [entry.id],
      timestamp: entry.timestamp.toISOString(),
      statusCode: entry.statusCode,
      tester: entry.tester,
    },
  }).catch((err: unknown) => feedFailures.add(err));
}
