import { createMemoPool, type Memo } from "@/memo";

/** How long a cached aggregation is served, by default. */
export const CACHE_TTL_MS = 15_000;

/** Bound on the entries kept: each can hold a day of samples. */
const MAX_ENTRIES = 24;

const aggregates = createMemoPool(MAX_ENTRIES, CACHE_TTL_MS);
const pools = [aggregates];

/**
 * The memo of one aggregation, sharing the bound of all the others unless it
 * takes its own, `ownEntries`: a value kept for hours needs one, as those that
 * change on every tick would push it out of the shared one.
 *
 * The memos are shared by the monitoring pages: a page loads its blocks at
 * once, the first one starts the scan and the others wait for the same promise,
 * then read the result until it expires.
 *
 * Keys name what was computed and over which range; the ranges themselves are
 * pinned to a clock that ticks every {@link CACHE_QUANTUM_MS} (see
 * `window.ts`), so the blocks of one page land on the same keys.
 */
export function aggregateMemo<T>(ownEntries?: number): Memo<T> {
  if (ownEntries === undefined) return aggregates.memo<T>();
  const pool = createMemoPool(ownEntries, CACHE_TTL_MS);
  pools.push(pool);
  return pool.memo<T>();
}

/**
 * Forget everything: for tests, after a setting changes what counts, and once
 * stored logs are rewritten.
 */
export function clearAggregateCache(): void {
  for (const pool of pools) pool.clear();
}
