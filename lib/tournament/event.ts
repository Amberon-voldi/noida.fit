import "server-only";

import { createHmac } from "node:crypto";
import { z } from "@/lib/zod";
import type { AuthUser } from "@/lib/auth";
import { getEventRecord, saveScopedEvent } from "@/lib/admin/content";
import { appwriteCollections as collections } from "@/lib/appwrite/config";
import { createAppwriteDocument, listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { indiaDateTime } from "@/lib/calendar";
import { storedCouponsOf, type StoredCoupon } from "@/lib/coupons";
import { getActivities, getCommunities, getPlaces } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { paidPrice } from "@/lib/pricing";
import { buddyLink } from "@/lib/services/friends";
import { guestHolderId, isGuestPassesConfigured, withGuestTable, type GuestRow } from "@/lib/services/gifts";
import { friendRef, isGuestHolder, putTournamentSeat } from "@/lib/services/participation";
import { tiersOf } from "@/lib/ticket-tiers";
import type { Community } from "@/types/community";
import type { Place } from "@/types/place";
import { ENTRY_FEES, registrationState, TOURNAMENT, TOURNAMENT_ID, type EntryFees, type Player, type RegistrationEntry, type RegistrationState } from "./winter-rally";

/**
 * Winter Rally as an ordinary event (its ID is TOURNAMENT_ID), so the organizer workspace, discount codes, guest
 * list and check-in all work on it. Registration keeps its own page: paid registrations become seats here, one per
 * player. The registering member checks in with their .fit ID; everyone else gets a guest pass.
 */

/** Its ticket types mirror the fixed entry fees (₹1,200 a person, BBQ included), for the organizer's views. */
const TIERS = { singles: "single", doubles: "double" } as const;

export interface TournamentSetup { hasEvent: boolean; fees: EntryFees; state: RegistrationState; coupons: StoredCoupon[] }

/** Fees, closing time and codes from the event; the built-in ones until an admin creates it. */
export async function getTournamentSetup(now = Date.now()): Promise<TournamentSetup> {
  const record = (await getEventRecord(TOURNAMENT_ID))?.record;
  if (!record) return { hasEvent: false, fees: ENTRY_FEES, state: registrationState(now), coupons: [] };
  // The fee is fixed per person, whatever the event's ticket types say; the event still needs them to open.
  const tiers = tiersOf(record);
  const fees = [TIERS.singles, TIERS.doubles].every(id => tiers.some(tier => tier.id === id)) ? ENTRY_FEES : { singles: null, doubles: null };
  const closesAt = String(record.bookingClosesAt ?? record.startsAt);
  const state = record.status === "published" ? registrationState(now, fees, closesAt) : record.status === "cancelled" ? "closed" : "soon";
  return { hasEvent: true, fees, state, coupons: storedCouponsOf(record) };
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const createEventSchema = z.object({ communitySlug: z.string().trim().min(1).max(120), startTime: clock, endTime: clock }).strict();
/** "19:30" as "07:30 PM". */
function clockLabel(value: string): string {
  const hour = Number(value.slice(0, 2));
  return `${String(hour % 12 || 12).padStart(2, "0")}${value.slice(2)} ${hour < 12 ? "AM" : "PM"}`;
}

/** Creates the event, published, under a club. Callers check that the user is an admin. */
export async function createTournamentEvent(user: Pick<AuthUser, "id">, input: z.infer<typeof createEventSchema>): Promise<void> {
  if (await getEventRecord(TOURNAMENT_ID)) throw new HttpError(409, "EVENT_EXISTS", "The Winter Rally event already exists");
  const [communities, activities, places] = await Promise.all([getCommunities(), getActivities(), getPlaces()]);
  const club = communities.find(item => item.slug === input.communitySlug);
  const place = places.find(item => `/place/${item.slug}` === TOURNAMENT.placePath);
  const activityId = club?.activityId ?? activities.find(item => item.slug === club?.category)?.id;
  if (!club || !activityId) throw new HttpError(400, "INVALID_EVENT", "Pick a published club that has an activity");
  if (!place) throw new HttpError(409, "INVALID_EVENT", "Rally & Roast isn’t published as a place");
  await saveScopedEvent(tournamentEventRecord(user.id, { ...club, activityId }, place, input));
}

export function tournamentEventRecord(organizerId: string, club: Pick<Community, "slug" | "name" | "category" | "crestUrl"> & { activityId: string }, place: Pick<Place, "slug" | "name" | "sector">, input: Pick<z.infer<typeof createEventSchema>, "startTime" | "endTime">) {
  const startTime = clockLabel(input.startTime), endTime = clockLabel(input.endTime);
  const singles = ENTRY_FEES.singles! / 100, doubles = ENTRY_FEES.doubles! / 100;
  return {
    id: TOURNAMENT_ID, slug: TOURNAMENT_ID, title: TOURNAMENT.name, demo: false, featured: false, attendeesCount: 0, status: "published",
    description: "Two days of pickleball at Rally & Roast, Sector 141, Noida. Saturday 9 January is for the age divisions; Sunday 10 January is Open + DUPR doubles and the new Boys/Girls pair category. Pick your categories and register on the tournament page.",
    category: club.category, activityId: club.activityId, communitySlug: club.slug, communityName: club.name, ...(club.crestUrl ? { communityCrestUrl: club.crestUrl } : {}),
    venueSlug: place.slug, venueName: place.name, sector: place.sector,
    date: TOURNAMENT.days[1], startTime, endTime,
    startsAt: indiaDateTime(TOURNAMENT.days[1], startTime).toISOString(), endsAt: indiaDateTime(TOURNAMENT.days[2], endTime).toISOString(),
    bookingClosesAt: new Date(TOURNAMENT.closesAt).toISOString(), capacity: 500, price: paidPrice(Math.min(singles, doubles)),
    tiers: [{ id: TIERS.singles, name: "Singles, BBQ included", price: singles }, { id: TIERS.doubles, name: "Doubles team (2 people), BBQ included", price: doubles }],
    whatToBring: ["Original photo ID", "Pickleball paddle"], organizerUserIds: [organizerId],
  };
}

/** A paid registration, as seats need it. `holder`: whose seat its lead player has; the member's own unless they registered someone else. */
export interface SeatedRegistration { userId: string; holder: string; lead: Player; entries: RegistrationEntry[]; amount: number; paymentRef: string }

export const samePlayer = (a: Player, b: Player) => a.phone === b.phone && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
export const passHolder = (player: Pick<Player, "phone">) => guestHolderId(TOURNAMENT_ID, player.phone);
/** A partner who registered themselves too already has that seat. */
export const partnerHolder = (partner: Player, all: SeatedRegistration[]) => all.find(item => samePlayer(item.lead, partner))?.holder ?? passHolder(partner);

/** The seats these registrations need: each lead's carries what they paid, partners' are covered by it. */
export function seatsFor(all: SeatedRegistration[]) {
  const seats = new Map<string, { player: Player; bookedBy: string; amount: number; paymentRef: string; lead: boolean }>();
  for (const item of all) {
    const seat = seats.get(item.holder);
    // Someone who registered twice (more categories later) has one seat with both payments added up.
    if (!seat) seats.set(item.holder, { player: item.lead, bookedBy: item.userId, amount: item.amount, paymentRef: item.paymentRef, lead: true });
    else { if (!seat.amount && item.amount) seat.paymentRef = item.paymentRef; seat.amount += item.amount; }
  }
  for (const item of all) for (const { partner } of item.entries) {
    if (!partner) continue;
    const holder = partnerHolder(partner, all);
    if (!seats.has(holder)) seats.set(holder, { player: partner, bookedBy: item.userId, amount: 0, paymentRef: friendRef(item.userId), lead: false });
  }
  return seats;
}

/** Unguessable, and the same every time, so two settles at once can't make two passes for one player. */
function passId(phone: string): string {
  const secret = process.env.APPWRITE_CHECKIN_SECRET;
  if (!secret || secret.length < 32) throw new HttpError(503, "CHECKIN_NOT_CONFIGURED", "Check-in is not configured");
  return `p${createHmac("sha256", secret).update(`tournament-pass:v1:${TOURNAMENT_ID}:${phone}`).digest().subarray(0, 18).toString("base64url")}`;
}

interface SeatRow { userId: string; status: string; amount?: number | null; paymentRef?: string | null }

/** Gives every paid player their seat and pass. Writes only what is missing or changed, so it is safe to repeat; the scheduler does. */
export async function syncTournamentSeats(all: SeatedRegistration[]): Promise<{ issued: number; failed: number }> {
  const result = { issued: 0, failed: 0 };
  if (!all.length || !isGuestPassesConfigured() || (await getEventRecord(TOURNAMENT_ID))?.record.status !== "published") return result;
  const [rows, passes] = await Promise.all([
    listAppwriteDocuments<SeatRow>(collections.rsvps, [Query.equal("eventId", TOURNAMENT_ID)]),
    withGuestTable(table => listAppwriteDocuments<GuestRow>(table, [Query.equal("eventId", TOURNAMENT_ID)])),
  ]);
  const current = new Map(rows.map(row => [row.userId, row])), phones = new Set(passes.map(pass => pass.phone));
  for (const [holder, seat] of seatsFor(all)) {
    const row = current.get(holder);
    const seated = row?.status === "confirmed" && (!seat.lead || ((row.amount ?? 0) === seat.amount && row.paymentRef === seat.paymentRef));
    const { name, phone } = seat.player;
    const needsPass = isGuestHolder(holder) && !phones.has(phone);
    if (seated && !needsPass) continue;
    try {
      if (needsPass) await withGuestTable(table => createAppwriteDocument<GuestRow>(table, { eventId: TOURNAMENT_ID, linkId: buddyLink(seat.bookedBy), name, phone, createdAt: new Date().toISOString() }, passId(phone)))
        .catch(error => { if ((error as { code?: unknown }).code !== 409) throw error; });
      if (!seated) await putTournamentSeat(holder, { ...(seat.amount ? { amount: seat.amount } : {}), ...(seat.lead ? { paymentStatus: "paid" as const } : {}), paymentRef: seat.paymentRef });
      result.issued += 1;
    } catch (error) {
      result.failed += 1;
      console.error("[tournament] A paid player has no seat yet; the scheduler tries again", { code: error instanceof HttpError ? error.code : "UNKNOWN" });
    }
  }
  return result;
}
