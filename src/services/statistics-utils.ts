import { LATENCY_BUCKETS_MS } from "@/types";

/**
 * Get today's timestamp at midnight (ms since epoch)
 */
export function getTodayTimestamp(): number {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** An empty latency histogram, one count per bucket of `LATENCY_BUCKETS_MS`. */
export function emptyHistogram(): number[] {
  return Array<number>(LATENCY_BUCKETS_MS.length + 1).fill(0);
}

/** Index of the histogram bucket a duration of `ms` falls in. */
export function latencyBucketIndex(ms: number): number {
  const index = LATENCY_BUCKETS_MS.findIndex((bound) => ms < bound);
  return index < 0 ? LATENCY_BUCKETS_MS.length : index;
}

/** The measured extremes of the durations a histogram counts. */
export interface LatencyRange {
  min: number;
  max: number;
}

/**
 * The `quantile` (0-1) of the durations a histogram counts, interpolated
 * linearly inside the bucket it lands in. With the measured `range`, the
 * bucket is narrowed to it (the open last bucket ends at the max) and the
 * answer never leaves it; without, the open last bucket answers its lower
 * bound. Null for an empty histogram.
 */
export function histogramQuantile(
  histogram: number[],
  quantile: number,
  range?: LatencyRange,
): number | null {
  const total = histogram.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  const clamp = (value: number) =>
    range ? Math.min(range.max, Math.max(range.min, value)) : value;
  const rank = quantile * total;
  let seen = 0;
  for (let index = 0; index < histogram.length; index++) {
    const count = histogram[index];
    if (count === 0 || seen + count < rank) {
      seen += count;
      continue;
    }
    const lower = clamp(index === 0 ? 0 : LATENCY_BUCKETS_MS[index - 1]);
    const isOpen = index === LATENCY_BUCKETS_MS.length;
    if (isOpen && !range) return lower;
    const upper = clamp(isOpen ? Infinity : LATENCY_BUCKETS_MS[index]);
    return lower + ((rank - seen) / count) * (upper - lower);
  }
  return clamp(LATENCY_BUCKETS_MS[LATENCY_BUCKETS_MS.length - 1]);
}

function selectInPlace(values: Float64Array, index: number): number {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const pivot = values[(low + high) >> 1];
    let left = low;
    let right = high;
    while (left <= right) {
      while (values[left] < pivot) left += 1;
      while (values[right] > pivot) right -= 1;
      if (left > right) break;
      [values[left], values[right]] = [values[right], values[left]];
      left += 1;
      right -= 1;
    }
    if (index <= right) high = right;
    else if (index >= left) low = left;
    else break;
  }
  return values[index];
}

/**
 * The `quantile` (0-1) of the values of every list, by nearest rank. Null
 * without a value.
 */
export function exactQuantile(
  lists: readonly number[][],
  quantile: number,
): number | null {
  const values = new Float64Array(
    lists.reduce((sum, list) => sum + list.length, 0),
  );
  if (values.length === 0) return null;
  let offset = 0;
  for (const list of lists) {
    values.set(list, offset);
    offset += list.length;
  }
  const rank = Math.ceil(quantile * values.length) - 1;
  return selectInPlace(values, Math.min(values.length - 1, Math.max(0, rank)));
}
