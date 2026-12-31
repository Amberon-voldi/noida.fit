/**
 * Weekly batches: one session form, saved once for every chosen weekday over a number of weeks.
 * Browser-safe, so the form counts the same dates the server creates.
 */
export const MAX_REPEAT_WEEKS = 12;
export const MAX_REPEAT_SESSIONS = 40;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const DAY = 86_400_000;

/** `days` are 0 (Sunday) to 6. Dates run from `start` (included when its weekday is chosen) for `weeks` whole weeks. */
export function repeatDates(start: string, days: number[], weeks: number): string[] {
  const first = Date.parse(`${start}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(first) || !Number.isInteger(weeks) || weeks < 1) return [];
  return Array.from({ length: weeks * 7 }, (_, index) => new Date(first + index * DAY))
    .filter(date => days.includes(date.getUTCDay()))
    .map(date => date.toISOString().slice(0, 10));
}

/** Moves an instant by the days between two dates: a batch's own closing time follows each session. */
export function shiftInstant(iso: string, from: string, to: string): string {
  return new Date(Date.parse(iso) + Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)).toISOString();
}
