import { logBackgroundFailure } from "@/services/background";
import { POLL_BOUNDS, pollIntervalMs } from "./outputs";

/** Handle returned by a polling trigger's `activate` and passed to `deactivate`. */
export interface PollHandle {
  timer?: NodeJS.Timeout;
  stopped: boolean;
}

/**
 * Starts a polling trigger: runs `poll` once right away, then on every clamped
 * interval until {@link stopPolling} marks the handle stopped. Overlapping
 * ticks are skipped and failures are logged without stopping the interval.
 */
export function startPolling(
  label: string,
  intervalSeconds: number | undefined,
  poll: (handle: PollHandle) => Promise<void>,
): PollHandle {
  const handle: PollHandle = { stopped: false };
  let polling = false;
  const run = async () => {
    if (polling || handle.stopped) return;
    polling = true;
    try {
      await poll(handle);
    } catch (err) {
      logBackgroundFailure(`[dms-api] ${label} poll failed:`, err);
    } finally {
      polling = false;
    }
  };
  void run();
  handle.timer = setInterval(
    () => void run(),
    pollIntervalMs(intervalSeconds, POLL_BOUNDS),
  );
  return handle;
}

export async function stopPolling(handle: PollHandle): Promise<void> {
  handle.stopped = true;
  clearInterval(handle.timer);
}
