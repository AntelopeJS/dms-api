/**
 * The start of the local day `days` days before the one starting at
 * `dayStart`. A day lasts 23 or 25 hours when the clock changes, so days are
 * not counted in hours.
 */
export function dayStartBefore(dayStart: number, days: number): number {
  const date = new Date(dayStart);
  date.setDate(date.getDate() - days);
  return date.setHours(0, 0, 0, 0);
}
