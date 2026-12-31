import type { Event } from "@/types/event";
import { eventBookingClosesAt } from "@/lib/booking-window";
import { tierPriceLabel } from "@/lib/ticket-tier-labels";

export interface TimetableSession { slug: string; title: string; time: string; detail: string; price: string; state: "open" | "full" | "closed"; spotsLeft?: number }
export interface TimetableDay { date: string; sessions: TimetableSession[] }

/** Upcoming sessions grouped by day, with whether each can still be booked. Expects them sorted by start. */
export function timetable(events: Event[], now: number): TimetableDay[] {
  const days = new Map<string, TimetableSession[]>();
  for (const event of events) {
    const left = event.capacity ? Math.max(0, event.capacity - event.attendeesCount) : undefined;
    const closes = eventBookingClosesAt(event);
    const state = Number.isFinite(closes) && closes <= now ? "closed" : left === 0 ? "full" : "open";
    const row: TimetableSession = {
      slug: event.slug, title: event.title, time: event.openEnded ? `${event.startTime} onwards` : `${event.startTime} – ${event.endTime}`,
      detail: [event.level, event.communityName].filter(Boolean).join(" · "),
      price: tierPriceLabel(event.tiers ?? [], /^free$/i.test(event.price.trim()) ? "Free" : event.price), state,
      ...(left !== undefined && left > 0 && left <= 10 ? { spotsLeft: left } : {}),
    };
    days.set(event.date, [...(days.get(event.date) ?? []), row]);
  }
  return [...days].map(([date, sessions]) => ({ date, sessions }));
}
