import "server-only";

import { createHash } from "node:crypto";
import { getEventRecord, saveScopedEvent } from "@/lib/admin/content";
import { appwriteCollections as collections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { getActivities, getCommunityBySlug, getEvents, getPlaceBySlug } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { paidPrice } from "@/lib/pricing";
import { liveTicket } from "@/lib/services/participation";
import { turfDates, turfSlots, turfTime, TURF_SLOT_MINUTES, type TurfDay, type TurfHire, type TurfSlot } from "@/lib/turf";
import type { Event } from "@/types/event";
import type { Place } from "@/types/place";

/** The same slot always has the same event, so two people opening it at once can't make two. */
function slotEventId(placeId: string, date: string, start: string): string {
  return `turf-${createHash("sha256").update(placeId).digest("hex").slice(0, 8)}-${date.replaceAll("-", "")}-${start.replace(":", "")}`;
}

/** A session listed at the venue (a coaching batch, a match) takes the turf. */
const clashes = (slot: TurfSlot, sessions: Event[]) => sessions.some(event => Date.parse(event.startsAt ?? "") < Date.parse(slot.endsAt) && Date.parse(event.endsAt ?? "") > Date.parse(slot.startsAt));
const sessionsAt = async (place: Place) => (await getEvents()).filter(event => event.venueSlug === place.slug && !event.rental);

/** The next two weeks of slots, with whether each can be booked; null when the venue's turf isn't open for hire. */
export async function getTurfDays(place: Place, now = Date.now()): Promise<TurfDay[] | null> {
  const hire = place.turf;
  if (!hire?.open || place.demo) return null;
  const days = turfDates(now).map(date => ({ date, slots: turfSlots(hire, date).filter(slot => Date.parse(slot.startsAt) > now) }));
  const ids = days.flatMap(({ date, slots }) => slots.map(slot => slotEventId(place.id, date, slot.start)));
  // Appwrite takes at most 100 values in one query.
  const chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, index * 100 + 100));
  const [sessions, events, tickets] = await Promise.all([
    sessionsAt(place),
    Promise.all(chunks.map(chunk => listAppwriteDocuments<{ status: string }>(collections.events, [Query.equal("$id", chunk)]))).then(lists => lists.flat()),
    Promise.all(chunks.map(chunk => listAppwriteDocuments<{ eventId: string; status: string; createdAt?: string }>(collections.rsvps, [Query.equal("eventId", chunk)]))).then(lists => lists.flat()),
  ]);
  const closed = new Set(events.filter(event => event.status !== "published").map(event => event.$id));
  const taken = new Map<string, number>();
  for (const ticket of tickets) if (liveTicket(ticket)) taken.set(ticket.eventId, (taken.get(ticket.eventId) ?? 0) + 1);
  return days.filter(day => day.slots.length).map(({ date, slots }) => ({
    date,
    slots: slots.map(slot => {
      const id = slotEventId(place.id, date, slot.start);
      const state = slot.blocked || closed.has(id) || clashes(slot, sessions) ? "closed" as const : (taken.get(id) ?? 0) >= hire.turfs ? "booked" as const : "open" as const;
      return { start: slot.start, time: turfTime(slot.startTime, slot.endTime), price: slot.price, night: slot.night, state };
    }),
  }));
}

function slotEvent(id: string, place: Place, hire: TurfHire, date: string, slot: TurfSlot, host: { slug: string; name: string; crestUrl?: string }, activity: { id: string; name: string }) {
  return {
    id, slug: `${place.slug}-${date}-${slot.start.replace(":", "")}`, title: `${activity.name} turf hire`, status: "published", demo: false, featured: false, attendeesCount: 0,
    description: `The turf at ${place.name} for ${TURF_SLOT_MINUTES / 60} hours. One booking covers your whole group. Show the ticket on your .fit ID when you arrive.`,
    category: "sports", activityId: activity.id, communitySlug: host.slug, communityName: host.name, ...(host.crestUrl ? { communityCrestUrl: host.crestUrl } : {}),
    venueSlug: place.slug, venueName: place.name, sector: place.sector, ...(place.coverImageUrl ? { coverImageUrl: place.coverImageUrl } : {}),
    date, startTime: slot.startTime, endTime: slot.endTime, startsAt: slot.startsAt, endsAt: slot.endsAt,
    price: paidPrice(slot.price), capacity: hire.turfs, rental: { placeId: place.id, start: slot.start },
  };
}

/** Opens a slot for booking and returns its event's slug. Holds nothing: the ticket checkout does. */
export async function openTurfSlot(placeSlug: string, date: string, start: string, now = Date.now()): Promise<{ id: string; slug: string }> {
  const place = await getPlaceBySlug(placeSlug);
  const hire = place?.turf;
  if (!place || !hire?.open || place.demo) throw new HttpError(404, "TURF_NOT_OPEN", "This turf isn’t open for booking");
  const slot = turfDates(now).includes(date) ? turfSlots(hire, date).find(item => item.start === start) : undefined;
  const unavailable = () => new HttpError(409, "SLOT_CLOSED", "That slot isn’t available. Pick another one.");
  if (!slot || slot.blocked || Date.parse(slot.startsAt) <= now || clashes(slot, await sessionsAt(place))) throw unavailable();
  const id = slotEventId(place.id, date, start);
  const existing = await getEventRecord(id);
  if (existing) {
    if (existing.record.status !== "published") throw unavailable();
    // Opened before the price or the number of turfs changed.
    if (existing.record.price !== paidPrice(slot.price) || existing.record.capacity !== hire.turfs) {
      await saveScopedEvent({ ...existing.record, price: paidPrice(slot.price), capacity: hire.turfs }, { updatedAt: existing.updatedAt });
    }
    return { id, slug: String(existing.record.slug) };
  }
  // The club that shares the venue's slug is the venue's own; any other club there has no say over its bookings.
  const [club, activities] = await Promise.all([getCommunityBySlug(place.slug), getActivities()]);
  const offered = activities.filter(item => place.activities?.includes(item.slug));
  const activity = offered.find(item => item.slug === "football") ?? offered[0];
  if (!activity) throw new HttpError(409, "TURF_NOT_OPEN", "This turf isn’t open for booking");
  const event = slotEvent(id, place, hire, date, slot, club ?? { slug: place.slug, name: place.name, crestUrl: place.logoUrl }, activity);
  try { await saveScopedEvent(event); } catch (error) {
    // Someone else opened it a moment ago.
    if ((error as { code?: unknown }).code !== 409) throw error;
  }
  return { id, slug: event.slug };
}
