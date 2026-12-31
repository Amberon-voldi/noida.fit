/**
 * Hiring a venue's turf by the slot. The rules live on the place (`turf`); a slot becomes an event, hidden from
 * the listings, when someone first opens it, so tickets, payment and check-in work on it as on any session.
 * Browser-safe.
 */
/** Times that can't be hired: on one `date`, or every week on `days` (0 is Sunday). "00:00" as `to` is midnight that night. */
export interface TurfBlock { date?: string; days: number[]; from: string; to: string }
export interface TurfHire {
  /** Off: the hours and prices are kept, but nothing can be booked. */
  open: boolean;
  /** Whole rupees a slot. A slot is priced by the time it starts. */
  dayPrice: number; nightPrice: number;
  nightFrom: string; nightTo: string;
  /** Bookings one slot can take. */
  turfs: number;
  blocked: TurfBlock[];
}
export interface TurfSlot { start: string; startTime: string; endTime: string; startsAt: string; endsAt: string; price: number; night: boolean; blocked: boolean }
export interface TurfSlotView { start: string; time: string; price: number; night: boolean; state: "open" | "booked" | "closed" }
export interface TurfDay { date: string; slots: TurfSlotView[] }

export const TURF_SLOT_MINUTES = 90;
export const TURF_DAYS_AHEAD = 14;
const DAY_MINUTES = 1440, IST = 330 * 60_000;

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const pad = (value: number) => String(value).padStart(2, "0");
const clock = (at: number) => `${pad(Math.floor(at / 60) % 24)}:${pad(at % 60)}`;
function label(at: number): string {
  const hour = Math.floor(at / 60) % 24;
  return `${pad(hour % 12 || 12)}:${pad(at % 60)} ${hour < 12 ? "AM" : "PM"}`;
}

/** "03:00 AM" and "04:30 AM" as "3:00 – 4:30 AM"; both halves of the day are named when they differ. */
export function turfTime(start: string, end: string): string {
  const [from, to] = [start, end].map(value => value.replace(/^0/, ""));
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} – ${to}`;
}

/** The India dates that can be booked, today first. */
export function turfDates(now: number): string[] {
  return Array.from({ length: TURF_DAYS_AHEAD }, (_, day) => new Date(now + IST + day * 86_400_000).toISOString().slice(0, 10));
}

/** The day's slots, midnight to midnight. A slot that touches a blocked time is blocked. */
export function turfSlots(hire: TurfHire, date: string): TurfSlot[] {
  const midnight = Date.parse(`${date}T00:00:00+05:30`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(midnight)) return [];
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay(), from = minutes(hire.nightFrom), to = minutes(hire.nightTo);
  return Array.from({ length: DAY_MINUTES / TURF_SLOT_MINUTES }, (_, index) => {
    const start = index * TURF_SLOT_MINUTES, end = start + TURF_SLOT_MINUTES;
    const night = from > to ? start >= from || start < to : start >= from && start < to;
    return {
      start: clock(start), startTime: label(start), endTime: label(end), night, price: night ? hire.nightPrice : hire.dayPrice,
      startsAt: new Date(midnight + start * 60_000).toISOString(), endsAt: new Date(midnight + end * 60_000).toISOString(),
      blocked: hire.blocked.some(block => (block.date ? block.date === date : block.days.includes(weekday)) && start < (minutes(block.to) || DAY_MINUTES) && end > minutes(block.from)),
    };
  });
}
