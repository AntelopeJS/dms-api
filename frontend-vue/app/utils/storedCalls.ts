import { HISTORY_MAX, type HistoryEntry, loadHistory } from './testerHistory'

/**
 * `entries` with the calls to `route` stored since they were loaded, by another
 * tab or by a call that ended off screen: newest first, one entry per call, the
 * one of `entries` when both hold it.
 */
export function withStoredCalls(
  route: string,
  entries: HistoryEntry[],
): HistoryEntry[] {
  const calls = new Map(
    [...loadHistory(route), ...entries].map((entry) => [
      entry.result.requestId ?? entry.at,
      entry,
    ]),
  )
  return [...calls.values()]
    .sort((left, right) => right.at - left.at)
    .slice(0, HISTORY_MAX)
}
