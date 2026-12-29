import { getConfig } from "@/config";
import { MS_PER_DAY } from "@/types";

/**
 * How far back the monitoring data reaches. Every window is clamped to what
 * is actually still stored (see `window.ts`): asking beyond the retention only
 * ever yields empty buckets, and the retention is configurable from the
 * Settings page, so the ceiling is read from the config rather than
 * hard-coded per endpoint.
 *
 * Longest day window the rollups can answer: their reads leave out the days
 * older than `statisticsLifetime`.
 */
export function getMaxStatsDays(): number {
  return Math.max(1, Math.round(getConfig().statisticsLifetime / MS_PER_DAY));
}

/**
 * Longest day window the raw request logs can answer. The Logs page reads
 * those rows directly rather than the day rollups, so it answers to
 * `requestLogRetention` — a separate setting from the statistics one, and the
 * ceiling its own period filter has to respect.
 */
export function getMaxLogDays(): number {
  return Math.max(1, Math.round(getConfig().requestLogRetention / MS_PER_DAY));
}
