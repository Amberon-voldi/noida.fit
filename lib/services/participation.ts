import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "@/lib/zod";
import { appwriteCollections as collections } from "@/lib/appwrite/config";
import {
  createAppwriteDocument, deleteAppwriteDocument, getAppwriteDocument, updateAppwriteDocument,
  listAppwriteDocuments, userDocumentPermissions, Query,
  type AppwriteDocument,
} from "@/lib/appwrite/database";
import { HttpError } from "@/lib/http";
import { MAX_TICKET_RUPEES, formatInr, paidPrice, parseEventPrice, ticketHoldEndsAt } from "@/lib/pricing";
import { turfSlots, TURF_SLOT_MINUTES, type TurfHire } from "@/lib/turf";
import { bookingCloseTime } from "@/lib/booking-window";
import { couponIdOf, couponTag, couponUses, discountedPrice, quoteCoupon, storedCouponsOf, type CouponQuote } from "@/lib/coupons";
import { FREE_COUPON_REF, ticketRefTags, tierIdOf, tiersOf, tierTag } from "@/lib/ticket-tiers";
import type { AuthUser } from "@/lib/auth";
import { TOURNAMENT, TOURNAMENT_ID, TOURNAMENT_PATH } from "@/lib/tournament/winter-rally";
import { getAdminServices } from "@/lib/appwrite/server";
import { clubOrganizerIds, organizerIdsOf } from "@/lib/services/organizers";
import type { RSVP, SavedItem, Membership, Participation, CheckIn } from "@/types/platform";

export type { RSVP, SavedItem, Membership, Participation, CheckIn } from "@/types/platform";
export type SavedItemType = SavedItem["itemType"];
export interface AccountParticipation {
  rsvps: RSVP[];
  savedItems: SavedItem[];
  memberships: Membership[];
  participations: Participation[];
  checkins: CheckIn[];
}

type Row<T> = Omit<T, "id">;
/** paymentRef stays server-side: only a reserved spot's WhatsApp contact reaches an RSVP DTO, read by its owner. */
type TicketRow = Omit<Row<RSVP>, "whatsapp"> & { paymentRef?: string };
type EventRecord = {
  slug: string;
  demo?: boolean;
  title: string;
  status: string;
  capacity?: number;
  startsAt: string;
  endsAt: string;
  organizerUserId?: string;
  communitySlug?: string;
  activityId: string;
  payload?: string;
};

export const documentIdSchema = z.string().trim().min(1).max(36).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const eventInputSchema = z.object({ eventId: documentIdSchema }).strict();
/** `amount` is still accepted from pages loaded before online payment, and ignored: paid tickets are held and paid through /api/payments/payu. */
export const rsvpInputSchema = z.object({ eventId: documentIdSchema, amount: z.number().int().positive().max(MAX_TICKET_RUPEES * 100).optional() }).strict();
export const savedInputSchema = z.object({ itemType: z.enum(["event", "place", "community"]), itemId: documentIdSchema }).strict();
export const followInputSchema = z.object({ communityId: documentIdSchema }).strict();
/** What the desk collected in hand (paise): the ticket's full price, to settle a spot still due or a walk-in's. */
export const collectedSchema = z.number().int().min(1).max(MAX_TICKET_RUPEES * 100);
/** `register`: the scanned member hasn't signed up and the session takes late sign-ups: give them a spot. */
export const checkInInputSchema = z.object({ eventId: documentIdSchema, token: z.string().trim().min(20).max(2048), register: z.literal(true).optional(), gift: z.literal(true).optional(), collected: collectedSchema.optional() }).strict();

/** What the desk did besides scanning: registered a walk-in, and/or took their payment in hand. */
/** The gift link id a spot gifted at the check-in desk carries ("gift:desk"), so the guest list shows it as a gift. */
export const DESK_GIFT = "desk";

export interface DeskAction { register?: boolean; collected?: number; /** Register a walk-in free, as a gift from the organizer. */ gift?: boolean }

function idFor(...parts: string[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 36);
}
export const rsvpDocumentId = (eventId: string, userId: string) => idFor("rsvp", eventId, userId);
export const checkInDocumentId = (eventId: string, userId: string) => idFor("checkin", eventId, userId);
export const participationDocumentId = (eventId: string, userId: string) => idFor("participation", eventId, userId);
export const savedItemDocumentId = (itemType: SavedItemType, itemId: string, userId: string) => idFor("saved", itemType, itemId, userId);
export const membershipDocumentId = (communityId: string, userId: string) => idFor("membership", communityId, userId);

/** A guest who claimed a gift spot without an account holds their seat under a server-made ID with this
 * prefix (lib/services/gifts.ts). It is never an Appwrite account. */
export const GUEST_HOLDER_PREFIX = "guest.";
export const isGuestHolder = (userId: string) => userId.startsWith(GUEST_HOLDER_PREFIX);
/** Members can read their own rows; a guest has no account, so their rows are server-only. */
const ownerPermissions = (userId: string) => isGuestHolder(userId) ? [] : userDocumentPermissions(userId);

function isCode(error: unknown, code: number): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

/** A spot reserved to pay later (reserveTicket) carries this paymentRef: the WhatsApp number its payment
 * link goes to, then the name the member gave. The number is a fixed 10 digits, so the name may hold anything. */
const WHATSAPP_REF = /^whatsapp:([6-9]\d{9}):(.+)$/;
export const whatsappPaymentRef = (phone: string, name: string) => `whatsapp:${phone}:${name}`;
export function whatsappContactOf(paymentRef: string | undefined): { name: string; phone: string } | undefined {
  const match = paymentRef ? WHATSAPP_REF.exec(paymentRef) : null;
  return match ? { phone: match[1], name: match[2] } : undefined;
}

/** Explicit field selection keeps DB metadata and future private attributes out of API DTOs. */
/** A paid event's ticket that a discount code made free (100% off): confirmed with nothing to pay. */
export const isFreeWithCode = (row: { status: string; paymentStatus?: string; paymentRef?: string }) =>
  row.status === "confirmed" && row.paymentStatus === "paid" && Boolean(row.paymentRef?.startsWith(`${FREE_COUPON_REF};`));
const rsvpDto = (r: AppwriteDocument<TicketRow>): RSVP => {
  const whatsapp = r.amount ? whatsappContactOf(r.paymentRef) : undefined;
  return {
    id: r.$id, eventId: r.eventId, userId: r.userId, status: r.status, seatNumber: r.seatNumber, createdAt: r.createdAt,
    ...(r.amount ? { amount: r.amount, paymentStatus: r.paymentStatus === "paid" ? "paid" as const : "pending" as const, ...(whatsapp ? { whatsapp } : {}) }
      : isFreeWithCode(r) ? { amount: 0, paymentStatus: "paid" as const }
      : r.paymentStatus === "gift" ? { paymentStatus: "gift" as const } : {}),
    ...(tierIdOf(r.paymentRef) ? { ticketTier: tierIdOf(r.paymentRef) } : {}),
  };
};
const savedDto = (r: AppwriteDocument<Row<SavedItem>>): SavedItem => ({ id: r.$id, itemId: r.itemId, itemType: r.itemType, userId: r.userId, createdAt: r.createdAt });
const membershipDto = (r: AppwriteDocument<Row<Membership>>): Membership => ({ id: r.$id, communityId: r.communityId, status: r.status, userId: r.userId, createdAt: r.createdAt });
const checkinDto = (r: AppwriteDocument<Row<CheckIn>>): CheckIn => ({ id: r.$id, eventId: r.eventId, userId: r.userId, timestamp: r.timestamp, verificationMethod: r.verificationMethod });
const participationDto = (r: AppwriteDocument<Row<Participation>>): Participation => ({ id: r.$id, eventId: r.eventId, userId: r.userId, activityId: r.activityId, title: r.title, occurredAt: r.occurredAt, status: r.status, source: r.source });

async function getEvent(eventId: string, published = true) {
  documentIdSchema.parse(eventId);
  const event = await getAppwriteDocument<EventRecord>(collections.events, eventId);
  if (!event) throw new HttpError(404, "EVENT_NOT_FOUND", "Event was not found");
  if (published && event.status !== "published") throw new HttpError(409, "EVENT_UNAVAILABLE", "This event is not available");
  return event;
}

function eventPayload(event: EventRecord): { price?: unknown; demo?: unknown; lateSignup?: unknown; bookingClosesAt?: unknown; coupons?: unknown; tiers?: unknown } {
  try {
    return JSON.parse(event.payload ?? "") ?? {};
  } catch {
    return {};
  }
}

const eventPricing = (event: EventRecord) => parseEventPrice(eventPayload(event).price);

/** The organizer lets people sign up after the start, and register walk-ins at the check-in desk. */
const allowsLateSignup = (event: EventRecord & { $id?: string }) => event.$id !== TOURNAMENT_ID && eventPayload(event).lateSignup === true;

/** The tournament is entered by category on its own page: a plain ticket would take money for no category. */
function assertPlainTickets(eventId: string): void {
  if (eventId === TOURNAMENT_ID) throw new HttpError(409, "REGISTER_ON_PAGE", `Choose your categories and register for ${TOURNAMENT.name} at noida.fit${TOURNAMENT_PATH}`);
}

/** A turf slot sells only while its venue still offers it, at the price it has now. */
async function assertSlotOpen(event: EventRecord): Promise<void> {
  const payload = eventPayload(event) as { rental?: { placeId: string; start: string }; date?: string; price?: string };
  if (!payload.rental) return;
  const place = await getAppwriteDocument<{ status: string; payload?: string }>(collections.places, payload.rental.placeId);
  const hire = place?.status === "published" ? (JSON.parse(place.payload ?? "{}") as { turf?: TurfHire }).turf : undefined;
  const slot = hire?.open ? turfSlots(hire, String(payload.date)).find(item => item.start === payload.rental!.start) : undefined;
  if (!slot || slot.blocked) throw new HttpError(409, "SLOT_CLOSED", "This slot isn’t available any more. Pick another one on the venue’s page.");
  if (payload.price !== paidPrice(slot.price)) throw new HttpError(409, "PRICE_CHANGED", "This slot’s price has changed. Open it again from the venue’s page.");
}

/** When sign-ups and gift claims close: the organizer's closing time, else the start (the end with late sign-ups). */
function signupClosesAt(event: EventRecord): number {
  const { start, end } = eventWindow(event);
  const closes = eventPayload(event).bookingClosesAt;
  return bookingCloseTime(start, end, { lateSignup: allowsLateSignup(event), bookingClosesAt: typeof closes === "string" ? closes : undefined });
}

/** What a payment needs to name an event and link back to it. Demo listings never take real money. */
export async function getTicketEvent(eventId: string): Promise<{ title: string; slug: string; demo: boolean }> {
  const event = await getEvent(eventId, false);
  return { title: event.title, slug: event.slug, demo: Boolean(event.demo ?? eventPayload(event).demo) };
}

async function requireItem(itemType: SavedItemType, itemId: string): Promise<void> {
  savedInputSchema.parse({ itemType, itemId });
  const collection = { event: collections.events, place: collections.places, community: collections.communities }[itemType];
  const item = await getAppwriteDocument<{ status: string }>(collection, itemId);
  if (!item) throw new HttpError(404, "ITEM_NOT_FOUND", "That item was not found");
  if (item.status !== "published") throw new HttpError(409, "ITEM_UNAVAILABLE", "That item is not available");
}

/** Check-in opens this long before an event starts, so gates and kit collection can run ahead of the programme. */
export const CHECKIN_OPENS_BEFORE_MS = 90 * 60_000;

export function eventWindow(event: { startsAt: string; endsAt: string }) {
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    throw new HttpError(409, "EVENT_DATES_INVALID", "The organizer needs to confirm this event’s schedule");
  }
  return { start, end, opensAt: start - CHECKIN_OPENS_BEFORE_MS, closesAt: end + 60 * 60_000 };
}

export type ParticipationControls = Pick<AccountParticipation, "rsvps" | "savedItems" | "memberships">;

/** When a member was checked in to an event, if they were. */
export async function getCheckInTime(eventId: string, userId: string): Promise<string | undefined> {
  return (await getAppwriteDocument<Row<CheckIn>>(collections.checkins, checkInDocumentId(eventId, userId)))?.timestamp;
}

/** Internal server DAL: callers must authenticate userId or explicitly enforce profile visibility.
 * Buttons need current intent, not the member's entire attendance history. No persistent cache. */
export async function getParticipationControls(userId: string): Promise<ParticipationControls> {
  documentIdSchema.parse(userId);
  const [rsvps, savedItems, memberships] = await Promise.all([
    // No select: Appwrite rejects a select naming the ticket attributes before `appwrite:setup` has added them.
    listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("userId", userId)]),
    listAppwriteDocuments<Row<SavedItem>>(collections.savedItems, [Query.equal("userId", userId), Query.select(["userId", "itemId", "itemType", "createdAt"])]),
    listAppwriteDocuments<Row<Membership>>(collections.memberships, [Query.equal("userId", userId), Query.select(["userId", "communityId", "status", "createdAt"])]),
  ]);
  return { rsvps: rsvps.map(rsvpDto), savedItems: savedItems.map(savedDto), memberships: memberships.map(membershipDto) };
}

/** Full account/history contract; all five collections still load concurrently. */
export async function getAccountParticipation(userId: string): Promise<AccountParticipation> {
  documentIdSchema.parse(userId);
  const [controls, participations, checkins] = await Promise.all([
    getParticipationControls(userId),
    listAppwriteDocuments<Row<Participation>>(collections.participations, [Query.equal("userId", userId), Query.select(["userId", "eventId", "activityId", "title", "occurredAt", "status", "source"])]),
    listAppwriteDocuments<Row<CheckIn>>(collections.checkins, [Query.equal("userId", userId), Query.select(["userId", "eventId", "timestamp", "verificationMethod"])]),
  ]);
  return { ...controls, participations: participations.map(participationDto), checkins: checkins.map(checkinDto) };
}

async function createOnce<T extends object>(collection: string, id: string, data: T, userId: string): Promise<AppwriteDocument<T>> {
  try {
    return await createAppwriteDocument(collection, data, id, ownerPermissions(userId));
  } catch (error) {
    if (!isCode(error, 409)) throw error;
    const existing = await getAppwriteDocument<T>(collection, id);
    if (existing) return existing;
    throw new HttpError(409, "RETRY_REQUIRED", "This item changed. Please try again.");
  }
}

async function deleteIfPresent(collection: string, id: string): Promise<void> {
  try {
    await deleteAppwriteDocument(collection, id);
  } catch (error) {
    if (!isCode(error, 404)) throw error;
  }
}

export async function saveItem(userId: string, itemType: SavedItemType, itemId: string): Promise<SavedItem> {
  documentIdSchema.parse(userId);
  await requireItem(itemType, itemId);
  return savedDto(await createOnce<Row<SavedItem>>(collections.savedItems, savedItemDocumentId(itemType, itemId, userId), {
    userId, itemId, itemType, createdAt: new Date().toISOString(),
  }, userId));
}

export async function unsaveItem(userId: string, itemType: SavedItemType, itemId: string): Promise<void> {
  documentIdSchema.parse(userId);
  savedInputSchema.parse({ itemType, itemId });
  // Removing a private bookmark must remain possible after its target is unpublished/deleted.
  await deleteIfPresent(collections.savedItems, savedItemDocumentId(itemType, itemId, userId));
}

export async function followCommunity(userId: string, communityId: string): Promise<Membership> {
  documentIdSchema.parse(userId);
  await requireItem("community", communityId);
  return membershipDto(await createOnce<Row<Membership>>(collections.memberships, membershipDocumentId(communityId, userId), {
    userId, communityId, status: "active", createdAt: new Date().toISOString(),
  }, userId));
}

export async function unfollowCommunity(userId: string, communityId: string): Promise<void> {
  documentIdSchema.parse(userId);
  documentIdSchema.parse(communityId);
  await deleteIfPresent(collections.memberships, membershipDocumentId(communityId, userId));
}

export async function getUserRsvp(eventId: string, userId: string): Promise<RSVP | null> {
  documentIdSchema.parse(eventId);
  documentIdSchema.parse(userId);
  const row = await getAppwriteDocument<TicketRow>(collections.rsvps, rsvpDocumentId(eventId, userId));
  return row ? rsvpDto(row) : null;
}

/** A free event's RSVP, confirmed at once. A paid event's ticket is never confirmed here: it starts
 * as a hold (holdTicket) and only a confirmed payment (confirmTicketPayment) confirms it. */
export async function createRsvp(userId: string, eventId: string): Promise<RSVP> {
  assertPlainTickets(eventId);
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId);
  const closes = signupClosesAt(event);
  if (Date.now() >= closes) throw new HttpError(409, "EVENT_STARTED", "RSVP is closed for this event");
  const existing = await getUserRsvp(eventId, userId);
  if (existing?.status === "confirmed") return existing;
  const pricing = eventPricing(event);
  if (pricing.kind === "paid") throw new HttpError(409, "PAYMENT_REQUIRED", `Tickets for this event are ${pricing.label}, confirmed once paid online.`);
  // A hold left from when the event had a price: the event is free now, so their seat is simply confirmed.
  if (existing?.status === "pending") {
    const fields = { status: "confirmed" as const, amount: null as unknown as undefined, paymentStatus: null as unknown as undefined, paymentRef: null as unknown as undefined };
    try {
      await updateAppwriteDocument(collections.rsvps, rsvpDocumentId(eventId, userId), fields);
      return { ...existing, status: "confirmed", amount: undefined, paymentStatus: undefined };
    } catch (error) {
      if (!isCode(error, 404)) throw error;
    }
  }
  return allocateSeat(event, eventId, userId, { status: "confirmed" }, closes);
}

const holdEnded = (row: { createdAt?: string }, now = Date.now()) => !(ticketHoldEndsAt(String(row.createdAt)) > now);

/**
 * A ticket's full price (paise) and type. An event with ticket types sells the type asked for (its first
 * type when none is named, as pages from before types did); one without sells its single price.
 */
function ticketPrice(event: EventRecord, tierId?: string): { amount: number; tierId?: string } {
  const pricing = eventPricing(event);
  if (pricing.kind !== "paid") throw new HttpError(409, "PRICE_CHANGED", "This event’s price has changed. Reload the page and try again.");
  const tiers = tiersOf(eventPayload(event));
  if (!tiers.length) {
    if (tierId) throw new HttpError(409, "TIER_UNAVAILABLE", "That ticket type isn’t available. Reload the page and try again.");
    return { amount: pricing.amount };
  }
  // A page that names no type (from before ticket types) shows the cheapest price, so it buys the cheapest type.
  const tier = tierId ? tiers.find(item => item.id === tierId) : [...tiers].sort((a, b) => a.price - b.price)[0];
  if (!tier) throw new HttpError(409, "TIER_UNAVAILABLE", "That ticket type isn’t available. Reload the page and try again.");
  return { amount: tier.price * 100, tierId: tier.id };
}

/** A new ticket is taken only at the price the member confirmed: its type's current one. Returns it (paise). */
function confirmedTicketPrice(event: EventRecord, expectedAmount: number, tierId?: string): { amount: number; tierId?: string } {
  const price = ticketPrice(event, tierId);
  if (expectedAmount !== price.amount) throw new HttpError(409, "PRICE_CHANGED", `This ticket is ${formatInr(price.amount)}. Check the price and confirm again.`);
  return price;
}

/** A seat held with no confirmed payment yet, or a ticket: what counts against a coupon's usage limit. */
export const liveTicket = (row: { status: string; createdAt?: string }) => row.status === "confirmed" || (row.status === "pending" && !holdEnded(row));

/** The member's price with a discount code (paise), checked against the coupon's expiry and usage limit. */
async function couponPrice(event: EventRecord, eventId: string, userId: string, code: string, tierId?: string): Promise<CouponQuote & { tierId?: string }> {
  if (eventPricing(event).kind !== "paid") throw new HttpError(409, "COUPON_INVALID", "This event has no ticket price to discount");
  const full = ticketPrice(event, tierId);
  const coupons = storedCouponsOf(eventPayload(event));
  if (!coupons.length) throw new HttpError(400, "COUPON_INVALID", "That discount code isn’t valid for this event");
  const rows = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId)]);
  // The member's own hold is re-priced, not counted twice.
  return { ...quoteCoupon(coupons, code, full.amount, couponUses(rows, liveTicket, userId)), ...(full.tierId ? { tierId: full.tierId } : {}) };
}

/** What a discount code makes a ticket cost, before the member pays. Changes nothing. */
export async function quoteTicketCoupon(userId: string, eventId: string, code: string, tierId?: string): Promise<CouponQuote> {
  assertPlainTickets(eventId);
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId);
  if (Date.now() >= signupClosesAt(event)) throw new HttpError(409, "EVENT_STARTED", "Ticket sales have closed for this event");
  return couponPrice(event, eventId, userId, code, tierId);
}

/**
 * A paid event's ticket starts as a hold: its seat is reserved (status "pending") for
 * TICKET_HOLD_MINUTES while the member pays, and only confirmTicketPayment confirms it. Returns the
 * member's existing ticket or hold instead of taking a second seat; retrying renews a hold that ran
 * out while its seat is still unclaimed. A hold keeps the price it was taken at, unless the member
 * applies a discount code or picks another ticket type, which re-prices it on the same seat. The type's
 * and coupon's ids are tagged onto the hold's paymentRef (";t=<id>;c=<id>").
 */
export async function holdTicket(userId: string, eventId: string, expectedAmount: number, couponCode?: string, tierId?: string): Promise<HeldTicket> {
  assertPlainTickets(eventId);
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId);
  const closes = signupClosesAt(event);
  if (Date.now() >= closes) throw new HttpError(409, "EVENT_STARTED", "Ticket sales have closed for this event");
  const id = rsvpDocumentId(eventId, userId);
  const existing = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (existing?.status === "confirmed") return held(existing);
  /** The price the member confirmed, and the paymentRef that records its type and coupon (null: neither). */
  const price = async (): Promise<{ amount: number; paymentRef: string | null }> => {
    await assertSlotOpen(event);
    if (!couponCode) {
      const full = confirmedTicketPrice(event, expectedAmount, tierId);
      return { amount: full.amount, paymentRef: full.tierId ? tierTag(full.tierId) : null };
    }
    const quote = await couponPrice(event, eventId, userId, couponCode, tierId);
    if (expectedAmount !== quote.amount) throw new HttpError(409, "PRICE_CHANGED", `With this code your ticket is ${formatInr(quote.amount)}. Check the price and confirm again.`);
    return { amount: quote.amount, paymentRef: `${quote.tierId ? tierTag(quote.tierId) : ""}${couponTag(quote.couponId)}` };
  };
  if (existing?.status === "pending") {
    const lapsed = holdEnded(existing);
    // A running hold keeps its price unless a code is applied or another type picked. One that ran out is
    // priced afresh, at the price the page shows now: a renewed hold never keeps an old price or a coupon
    // past its expiry or usage limit.
    const reprice = lapsed || Boolean(couponCode) || (tierId !== undefined && tierId !== tierIdOf(existing.paymentRef));
    if (!reprice) return held(existing);
    const changes: Partial<TicketRow> = lapsed ? { createdAt: new Date().toISOString() } : {};
    if (reprice) {
      const { amount, paymentRef } = await price();
      Object.assign(changes, { amount: storedAmount(amount), paymentRef: paymentRef as string | undefined });
    }
    // Re-read just before writing: a payment that confirmed this hold a moment ago wins over a new price.
    const latest = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
    if (latest && (latest.status === "confirmed" || latest.paymentStatus === "paid")) return held(latest);
    try {
      await updateAppwriteDocument(collections.rsvps, id, changes);
      return held({ ...existing, ...changes });
    } catch (error) {
      if (!isCode(error, 404)) throw error;
      // Released to someone else a moment ago: take a new seat below.
    }
  }
  const { amount, paymentRef } = await price();
  const rsvp = await allocateSeat(event, eventId, userId, { status: "pending", amount: storedAmount(amount), paymentStatus: "pending", ...(paymentRef ? { paymentRef } : {}) }, closes);
  // A concurrent request may have taken the seat with other tags: read back what was stored.
  const row = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  return row ? held(row) : { ...rsvp, refTags: paymentRef ?? "" };
}

/** The rsvps amount attribute holds at least 1 paisa: a hold a discount code made free stores no amount (null). */
const storedAmount = (amount: number): number | undefined => amount > 0 ? amount : null as unknown as undefined;

/** A hold or ticket, with the ticket type and coupon tags its paymentRef carries (server-side only). */
export type HeldTicket = RSVP & { refTags: string };
const held = (row: AppwriteDocument<TicketRow>): HeldTicket => ({ ...rsvpDto(row), refTags: ticketRefTags(row.paymentRef) });

/**
 * Confirms a hold that a discount code priced at nothing (100% off, or a flat amount at least the price):
 * there is nothing for PayU to take, so the ticket is issued here. Only a hold holdTicket priced with a
 * coupon qualifies, and only while it runs; its paymentRef becomes "coupon;t=<type>;c=<coupon>", so the
 * coupon keeps counting against its usage limit and the guest list shows the type. Idempotent.
 */
export async function confirmFreeTicket(userId: string, eventId: string): Promise<RSVP> {
  const id = rsvpDocumentId(documentIdSchema.parse(eventId), documentIdSchema.parse(userId));
  const row = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (row && isFreeWithCode(row)) return rsvpDto(row);
  const tags = ticketRefTags(row?.paymentRef);
  if (!row || row.status !== "pending" || row.amount || !couponIdOf(tags)) throw new HttpError(409, "NOT_FREE", "This ticket isn’t free. Check the price and confirm again.");
  if (holdEnded(row)) throw new HttpError(409, "HOLD_ENDED", "Your seat hold ran out. Apply the code again to book.");
  const changes = { status: "confirmed", paymentStatus: "paid", paymentRef: `${FREE_COUPON_REF}${tags}`.slice(0, 128) } as const;
  await updateAppwriteDocument(collections.rsvps, id, changes);
  return rsvpDto({ ...row, ...changes });
}

/**
 * A paid event's spot booked to pay later, while online payment is off (PAID_TICKET_BOOKING): confirmed
 * at once with its price due, and the organizer sends the payment link to the member's WhatsApp number,
 * kept in paymentRef. Returns the member's existing spot instead of taking a second seat. An unpaid hold
 * from an earlier checkout becomes the reserved spot, at the price it was held at.
 */
export async function reserveTicket(userId: string, eventId: string, expectedAmount: number, contact: { name: string; phone: string }): Promise<RSVP> {
  assertPlainTickets(eventId);
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId);
  const closes = signupClosesAt(event);
  if (Date.now() >= closes) throw new HttpError(409, "EVENT_STARTED", "Ticket sales have closed for this event");
  const id = rsvpDocumentId(eventId, userId);
  const existing = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (existing?.status === "confirmed") return rsvpDto(existing);
  const fields = { status: "confirmed" as const, paymentStatus: "pending" as const, paymentRef: whatsappPaymentRef(contact.phone, contact.name) };
  if (existing?.status === "pending" && existing.amount) {
    try {
      await updateAppwriteDocument(collections.rsvps, id, fields);
      return rsvpDto({ ...existing, ...fields });
    } catch (error) {
      if (!isCode(error, 404)) throw error;
      // Released to someone else a moment ago: take a new seat below.
    }
  }
  await assertSlotOpen(event);
  const { amount } = confirmedTicketPrice(event, expectedAmount);
  return allocateSeat(event, eventId, userId, { ...fields, amount }, closes);
}

/** A ticket PayU confirmed carries this reference prefix (lib/services/ticket-payments.ts); only PayU changes it. */
export const isPaidOnline = (paymentRef: string | undefined) => Boolean(paymentRef?.startsWith("payu:"));

/**
 * An event's organizer records a ticket's payment by hand: paid (e.g. through the WhatsApp link) or still
 * due. The ticket is found by its spot, so no account ID reaches the organizer. Only paymentStatus changes:
 * the WhatsApp contact stays for the organizer, and a ticket paid on PayU is left to PayU.
 */
export async function setTicketPaid(operator: Pick<AuthUser, "id" | "labels">, eventId: string, seatNumber: number, paid: boolean): Promise<{ seatNumber: number; paid: boolean }> {
  const event = await getEvent(eventId, false);
  if (!(await managesEvent(operator, { organizerIds: organizerIdsOf(event), communitySlug: event.communitySlug }))) {
    throw new HttpError(403, "ORGANIZER_REQUIRED", "Only this session’s organizers or an administrator can update its payments");
  }
  const [row] = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", event.$id), Query.equal("seatNumber", seatNumber), Query.limit(1)]);
  if (!row || row.status !== "confirmed" || !row.amount) throw new HttpError(404, "TICKET_NOT_FOUND", "No ticket holds that spot");
  if (isPaidOnline(row.paymentRef)) throw new HttpError(409, "PAID_ONLINE", "This ticket was paid online through PayU, so its payment can’t be changed here");
  if ((row.paymentStatus === "paid") !== paid) await updateAppwriteDocument(collections.rsvps, row.$id, { paymentStatus: paid ? "paid" : "pending" });
  return { seatNumber, paid };
}

/**
 * Checks in a member from the guest list, by their spot, for someone who can't show a QR (no signal, flat
 * phone). The desk's rules: this event's organizers or an admin, inside the check-in window, a confirmed spot
 * that's paid (or free/gifted). verificationMethod "organizer_manual". A second tap returns the first check-in.
 */
export async function checkInBySeat(operator: Pick<AuthUser, "id" | "labels">, eventId: string, seatNumber: number) {
  const event = await getOperatedEvent(operator, eventId);
  const window = validateCheckInEvent(event);
  const [row] = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", event.$id), Query.equal("seatNumber", seatNumber), Query.limit(1)]);
  if (!row || row.status !== "confirmed") throw new HttpError(404, "TICKET_NOT_FOUND", "No confirmed spot has that number");
  const id = checkInDocumentId(event.$id, row.userId);
  const existing = await getAppwriteDocument<Row<CheckIn>>(collections.checkins, id);
  if (existing) {
    // A second tap also puts the session on their .fit ID if the first one didn't get that far.
    if (!isGuestHolder(row.userId)) await ensureVerifiedParticipation(row.userId, event, checkinDto(existing));
    return { eventId: event.$id, checkedInAt: existing.timestamp, alreadyCheckedIn: true };
  }
  if (event.status !== "published") throw new HttpError(409, "EVENT_UNAVAILABLE", "This event is not available for new check-ins");
  const now = Date.now();
  if (now < window.opensAt || now >= window.closesAt) throw new HttpError(409, "CHECKIN_CLOSED", "Check-in is outside the event window");
  if (row.amount && row.paymentStatus !== "paid") throw new HttpError(402, "PAYMENT_DUE", `This spot’s ${formatInr(row.amount)} isn’t paid yet. Tap Mark paid once they’ve paid (or Make gift), then check them in.`, undefined, { amountDue: row.amount });
  const checkin = checkinDto(await createOnce<Row<CheckIn>>(collections.checkins, id, { eventId: event.$id, userId: row.userId, timestamp: new Date().toISOString(), verificationMethod: "organizer_manual" }, row.userId));
  if (!isGuestHolder(row.userId)) await ensureVerifiedParticipation(row.userId, event, checkin, true);
  return { eventId: event.$id, checkedInAt: checkin.timestamp, alreadyCheckedIn: false };
}

/**
 * Records attendance an admin vouches for (they were at the desk, but no scan was saved): a check-in with
 * verificationMethod "admin", at the given time, and the session on their .fit ID. Needs a confirmed spot.
 * Idempotent: an existing check-in is kept as it is.
 */
export async function adminCheckIn(eventId: string, userId: string, at?: string): Promise<CheckIn> {
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId, false);
  const ticket = await getUserRsvp(event.$id, userId);
  if (ticket?.status !== "confirmed") throw new HttpError(409, "RSVP_REQUIRED", "They need a confirmed spot before they can be checked in");
  const timestamp = at && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : new Date().toISOString();
  const checkin = checkinDto(await createOnce<Row<CheckIn>>(collections.checkins, checkInDocumentId(event.$id, userId), { eventId: event.$id, userId, timestamp, verificationMethod: "admin" }, userId));
  await ensureVerifiedParticipation(userId, event, checkin, true);
  return checkin;
}

/**
 * An event's organizer waives a ticket still due: it becomes a free gifted spot (Gift (at the desk) on the guest
 * list), keeping its seat and any check-in. Never a ticket paid online or already paid.
 */
export async function setTicketGift(operator: Pick<AuthUser, "id" | "labels">, eventId: string, seatNumber: number): Promise<{ seatNumber: number; gift: true }> {
  const event = await getEvent(eventId, false);
  if (!(await managesEvent(operator, { organizerIds: organizerIdsOf(event), communitySlug: event.communitySlug }))) {
    throw new HttpError(403, "ORGANIZER_REQUIRED", "Only this session’s organizers or an administrator can update its tickets");
  }
  const [row] = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", event.$id), Query.equal("seatNumber", seatNumber), Query.limit(1)]);
  if (!row || row.status !== "confirmed") throw new HttpError(404, "TICKET_NOT_FOUND", "No ticket holds that spot");
  if (row.paymentStatus === "gift") return { seatNumber, gift: true };
  if (!row.amount) throw new HttpError(409, "TICKET_FREE", "This spot is already free");
  if (isPaidOnline(row.paymentRef) || row.paymentStatus === "paid") throw new HttpError(409, "TICKET_PAID", "This ticket is paid, so it can’t be made a gift. Refund it first.");
  await updateAppwriteDocument(collections.rsvps, row.$id, { amount: null, paymentStatus: "gift", paymentRef: `gift:${DESK_GIFT}` });
  return { seatNumber, gift: true };
}

/**
 * An event's organizer takes back a spot a discount code made free (a test booking, or a code given out by
 * mistake): nothing was paid, so there is nothing to refund, and the code's use is freed. Never a spot
 * someone has checked in with, and never a paid or gifted one.
 */
export async function removeFreeCodeTicket(operator: Pick<AuthUser, "id" | "labels">, eventId: string, seatNumber: number): Promise<{ seatNumber: number; removed: true }> {
  const event = await getEvent(eventId, false);
  if (!(await managesEvent(operator, { organizerIds: organizerIdsOf(event), communitySlug: event.communitySlug }))) {
    throw new HttpError(403, "ORGANIZER_REQUIRED", "Only this session’s organizers or an administrator can update its tickets");
  }
  const [row] = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", event.$id), Query.equal("seatNumber", seatNumber), Query.limit(1)]);
  if (!row || row.status !== "confirmed") throw new HttpError(404, "TICKET_NOT_FOUND", "No ticket holds that spot");
  if (!isFreeWithCode(row)) throw new HttpError(409, "NOT_FREE_WITH_CODE", "Only a spot a discount code made free can be removed here");
  if (await getAppwriteDocument(collections.checkins, checkInDocumentId(event.$id, row.userId))) throw new HttpError(409, "ALREADY_CHECKED_IN", "They’ve already checked in, so this spot stays");
  await deleteIfPresent(collections.rsvps, row.$id);
  return { seatNumber, removed: true };
}

/** Still waiting on its WhatsApp payment link: a confirmed spot booked to pay later, not yet paid. */
const awaitingWhatsappPayment = (row: TicketRow) => row.status === "confirmed" && Boolean(row.amount) && row.paymentStatus !== "paid" ? whatsappContactOf(row.paymentRef) : undefined;

/**
 * A member changed their mobile number in settings: the payment links for their spots booked to pay on
 * WhatsApp, still unpaid, for sessions that haven't started, now go to it. The name they booked with stays.
 * Paid tickets and everyone else's are never touched. Returns how many spots changed.
 */
export async function updateWhatsappNumber(userId: string, phone: string): Promise<number> {
  documentIdSchema.parse(userId);
  const rows = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("userId", userId)]);
  let updated = 0;
  for (const row of rows) {
    const contact = row.userId === userId ? awaitingWhatsappPayment(row) : undefined;
    if (!contact || contact.phone === phone) continue;
    const event = await getAppwriteDocument<EventRecord>(collections.events, row.eventId);
    try {
      if (!event || Date.now() >= eventWindow(event).start) continue;
    } catch {
      continue;
    }
    // Re-read just before writing: a payment that confirmed a moment ago keeps its own reference.
    const latest = await getAppwriteDocument<TicketRow>(collections.rsvps, row.$id);
    if (!latest || latest.paymentRef !== row.paymentRef || !awaitingWhatsappPayment(latest)) continue;
    await updateAppwriteDocument(collections.rsvps, row.$id, { paymentRef: whatsappPaymentRef(phone, contact.name) });
    updated += 1;
  }
  return updated;
}

/**
 * A spot the organizer gave away with a gift link (lib/services/gifts.ts): confirmed at once and never
 * charged, on free and paid events alike. It takes a seat like any RSVP, so capacity still applies.
 * A member part-way through paying has their hold turned into the gift ticket; if that payment completes
 * too, settling it finds no hold and flags it for refund. `claimed` is false when the member already
 * had a spot of their own: the gift is left for someone else.
 */
export async function claimGiftTicket(userId: string, eventId: string, giftRef: string, spots?: number): Promise<{ rsvp: RSVP; claimed: boolean }> {
  const result = await claimGiftSeat(userId, eventId, giftRef);
  if (!result.claimed || spots === undefined || result.converted) return { rsvp: result.rsvp, claimed: result.claimed };
  // Two claims can pass the link's count at once: the one past its spots gives its seat back.
  const claims = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId), Query.equal("paymentRef", giftRef)]);
  const confirmed = claims.filter(row => row.status === "confirmed").sort((a, b) => String(a.$createdAt).localeCompare(String(b.$createdAt)) || a.$id.localeCompare(b.$id));
  if (confirmed.findIndex(row => row.userId === userId) >= spots) {
    await deleteIfPresent(collections.rsvps, rsvpDocumentId(eventId, userId));
    throw new HttpError(409, "GIFT_USED", spots === 1 ? "This gift has already been claimed." : "Every spot on this gift has been claimed.");
  }
  return { rsvp: result.rsvp, claimed: result.claimed };
}

/** `converted`: the member's own unpaid hold became the gift (never rolled back: that would lose their seat). */
async function claimGiftSeat(userId: string, eventId: string, giftRef: string): Promise<{ rsvp: RSVP; claimed: boolean; converted?: true }> {
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId);
  const closes = signupClosesAt(event);
  if (Date.now() >= closes) throw new HttpError(409, "EVENT_STARTED", "Sign-ups for this session have closed");
  const id = rsvpDocumentId(eventId, userId);
  const existing = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (existing?.status === "confirmed") return { rsvp: rsvpDto(existing), claimed: existing.paymentRef === giftRef };
  const fields = { status: "confirmed" as const, paymentStatus: "gift" as const, paymentRef: giftRef };
  if (existing?.status === "pending") {
    try {
      await updateAppwriteDocument(collections.rsvps, id, { ...fields, amount: null });
      return { rsvp: rsvpDto({ ...existing, ...fields, amount: undefined }), claimed: true, converted: true };
    } catch (error) {
      if (!isCode(error, 404)) throw error;
      // Released to someone else a moment ago: take a new seat below.
    }
  }
  return { rsvp: await allocateSeat(event, eventId, userId, fields, closes), claimed: true };
}

/**
 * Takes the lowest free seat for an RSVP, ticket or hold; seat holders are never displaced. Only when
 * no seat is free is one reclaimed from someone else's hold that ran out unpaid.
 *
 * The atomic create + unique(eventId,seatNumber) index serializes allocation, NOT the preceding read.
 * Every proposed seat is in [1,capacity]. A second unique(eventId,userId) index and deterministic user
 * ID prohibit duplicate reservations. Never upsert an RSVP: that could overwrite a seat owner.
 */
async function allocateSeat(event: EventRecord, eventId: string, userId: string, fields: Partial<TicketRow> & Pick<TicketRow, "status">, closesAt = Infinity): Promise<RSVP> {
  const capacity = event.capacity;
  if (!Number.isSafeInteger(capacity) || !capacity || capacity < 1 || capacity > 100_000) {
    throw new HttpError(409, "CAPACITY_UNAVAILABLE", "The organizer needs to confirm event capacity");
  }
  const current = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId)]);
  const holders = new Map(current.map((row) => [row.seatNumber, row]));
  const now = Date.now();
  const free: number[] = [];
  const lapsed: AppwriteDocument<TicketRow>[] = [];
  for (let seatNumber = 1; seatNumber <= capacity; seatNumber += 1) {
    const holder = holders.get(seatNumber);
    if (!holder) free.push(seatNumber);
    else if (holder.status === "pending" && holder.userId !== userId && holdEnded(holder, now)) lapsed.push(holder);
  }
  const claim = async (seatNumber: number): Promise<RSVP | null> => {
    if (Date.now() >= closesAt) throw new HttpError(409, "EVENT_STARTED", "RSVP is closed for this event");
    try {
      return rsvpDto(await createAppwriteDocument<TicketRow>(collections.rsvps, {
        eventId, userId, seatNumber, createdAt: new Date().toISOString(), ...fields,
      }, rsvpDocumentId(eventId, userId), ownerPermissions(userId)));
    } catch (error) {
      // `npm run appwrite:setup` adds the ticket attributes; until then Appwrite rejects them.
      if (fields.amount && isCode(error, 400)) throw new HttpError(503, "TICKETS_NOT_CONFIGURED", "Tickets for paid events are not switched on yet. Please try again later.");
      if (!isCode(error, 409)) throw error;
      // The member got a seat in a concurrent request, or another attendee owns this one (the unique index keeps it safe).
      return getUserRsvp(eventId, userId);
    }
  };
  /** The capacity read above can be stale (an organizer lowered it meanwhile): a seat past the new limit is given back. */
  const withinCapacity = async (rsvp: RSVP): Promise<RSVP> => {
    const latest = await getAppwriteDocument<EventRecord>(collections.events, eventId).catch(() => null);
    if (!latest || typeof latest.capacity !== "number" || rsvp.seatNumber <= latest.capacity || rsvp.userId !== userId) return rsvp;
    await deleteIfPresent(collections.rsvps, rsvpDocumentId(eventId, userId));
    throw new HttpError(409, "EVENT_FULL", (eventPayload(event) as { rental?: unknown }).rental ? "Someone else has just taken this slot. Pick another one." : "This event is currently full");
  };
  for (const seatNumber of free) {
    const rsvp = await claim(seatNumber);
    if (rsvp) return withinCapacity(rsvp);
  }
  for (const hold of lapsed) {
    if (!(await releaseLapsedHold(hold.$id))) continue;
    const rsvp = await claim(hold.seatNumber);
    if (rsvp) return withinCapacity(rsvp);
  }
  throw new HttpError(409, "EVENT_FULL", (eventPayload(event) as { rental?: unknown }).rental ? "Someone else has just taken this slot. Pick another one." : "This event is currently full");
}

/** Frees the seat of a hold that ran out unpaid. Re-read first: a payment may have just confirmed it.
 * Appwrite has no conditional delete, so a payment confirmed in the instant between the re-read and the
 * delete loses its row; the next settle of that payment (PayU's webhook usually follows the redirect)
 * reissues the ticket or flags the payment for refund. That needs a payment finishing more than
 * TICKET_HOLD_MINUTES late at the moment someone else takes the last seat. */
async function releaseLapsedHold(id: string): Promise<boolean> {
  const row = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (!row) return true;
  if (row.status !== "pending" || !holdEnded(row)) return false;
  await deleteIfPresent(collections.rsvps, id);
  return true;
}

/** A friend's seat at a session the member booked: the paymentRef prefix every seat a member bought for friends carries. */
export const friendRef = (buyerId: string) => `buddy:${buyerId}`;

/**
 * A free session's seat for a friend the member brings, held under the friend's guest holder ID and tagged
 * with the member's friendRef. Returns the existing seat when the friend already has one.
 */
export async function claimFriendSeat(holderId: string, eventId: string, buyerId: string): Promise<{ rsvp: RSVP; fresh: boolean }> {
  assertPlainTickets(eventId);
  documentIdSchema.parse(holderId);
  const event = await getEvent(eventId);
  const closes = signupClosesAt(event);
  if (Date.now() >= closes) throw new HttpError(409, "EVENT_STARTED", "RSVP is closed for this event");
  if (eventPricing(event).kind === "paid") throw new HttpError(409, "PAYMENT_REQUIRED", "Friends' tickets for this event are bought at checkout.");
  const existing = await getUserRsvp(eventId, holderId);
  if (existing?.status === "confirmed") return { rsvp: existing, fresh: false };
  return { rsvp: await allocateSeat(event, eventId, holderId, { status: "confirmed", paymentRef: friendRef(buyerId) }, closes), fresh: true };
}

/** What a friend's ticket of this type costs (paise): the full price; discount codes are for the member's own ticket. */
export async function friendTicketPrice(eventId: string, tierId?: string): Promise<number> {
  return ticketPrice(await getEvent(eventId), tierId).amount;
}

/**
 * Holds a friend's seat while the member pays for it with their own ticket: status "pending" like any hold,
 * priced at the type's full price and tagged "buddy:<member>:<txnid>" so settling that payment confirms it.
 * A friend who already has a confirmed seat can't be bought another (FRIEND_ALREADY_GOING).
 */
export async function holdFriendSeat(holderId: string, eventId: string, buyerId: string, txnid: string, tierId?: string): Promise<RSVP> {
  assertPlainTickets(eventId);
  documentIdSchema.parse(holderId);
  const event = await getEvent(eventId);
  const closes = signupClosesAt(event);
  if (Date.now() >= closes) throw new HttpError(409, "EVENT_STARTED", "Ticket sales have closed for this event");
  const full = ticketPrice(event, tierId);
  const paymentRef = `${friendRef(buyerId)}:${txnid}${full.tierId ? tierTag(full.tierId) : ""}`;
  const id = rsvpDocumentId(eventId, holderId);
  const existing = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (existing?.status === "confirmed") throw new HttpError(409, "FRIEND_ALREADY_GOING", "One of your friends already has a spot at this session. Remove them and try again.");
  const fields = { status: "pending" as const, amount: full.amount, paymentStatus: "pending" as const, paymentRef, createdAt: new Date().toISOString() };
  if (existing) {
    try {
      await updateAppwriteDocument(collections.rsvps, id, fields);
      return rsvpDto({ ...existing, ...fields });
    } catch (error) {
      if (!isCode(error, 404)) throw error;
    }
  }
  const { createdAt: _createdAt, ...seat } = fields;
  void _createdAt;
  return allocateSeat(event, eventId, holderId, seat, closes);
}

/**
 * The friends' seats one payment covers: holds tagged "buddy:<member>:<txnid>", and seats it already
 * confirmed (paymentRef "<payment>;b=<member>…"). Their amounts add up to the friends' share of the payment.
 */
export async function friendSeatsForPayment(eventId: string, buyerId: string, txnid: string, paymentRef: string): Promise<Array<RSVP & { paid: boolean; rowId: string; ref: string }>> {
  const hold = `${friendRef(buyerId)}:${txnid}`;
  const paid = `${paymentRef};b=${buyerId}`;
  const rows = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId)]);
  return rows.flatMap((row): Array<RSVP & { paid: boolean; rowId: string; ref: string }> => {
    const ref = row.paymentRef ?? "";
    if (ref.startsWith(paid)) return [{ ...rsvpDto(row), paid: true, rowId: row.$id, ref }];
    if (ref === hold || ref.startsWith(`${hold};`)) return [{ ...rsvpDto(row), paid: false, rowId: row.$id, ref }];
    return [];
  });
}

/** Every seat a member holds or bought for friends at one session, paid or not. */
export async function friendSeatsOf(eventId: string, buyerId: string): Promise<RSVP[]> {
  const prefix = friendRef(buyerId);
  const rows = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId)]);
  return rows.filter(row => row.paymentRef === prefix || row.paymentRef?.startsWith(`${prefix}:`) || row.paymentRef?.includes(`;b=${buyerId}`)).map(rsvpDto);
}

/**
 * Confirms the friends' seats a payment covered, once PayU confirms it: each becomes a paid ticket whose
 * paymentRef names the payment and, after ";b=", the member who bought it. Safe to repeat.
 */
export async function confirmFriendSeats(eventId: string, buyerId: string, txnid: string, paymentRef: string): Promise<RSVP[]> {
  const seats = await friendSeatsForPayment(eventId, buyerId, txnid, paymentRef);
  const confirmed: RSVP[] = [];
  for (const seat of seats) {
    if (seat.paid) { confirmed.push(seat); continue; }
    const tags = /(?:;[tc]=[a-z0-9]+)+$/.exec(seat.ref)?.[0] ?? "";
    const paidRef = `${paymentRef};b=${buyerId}${tags}`.slice(0, 128);
    await updateAppwriteDocument(collections.rsvps, seat.rowId, { status: "confirmed", paymentStatus: "paid", paymentRef: paidRef });
    confirmed.push({ ...seat, status: "confirmed", paymentStatus: "paid" });
  }
  return confirmed;
}

/** A tournament player's confirmed seat, for a registration already paid (lib/tournament/event.ts). Replaces a gift or an older amount. */
export async function putTournamentSeat(holderId: string, fields: { amount?: number; paymentStatus?: "paid"; paymentRef: string }): Promise<void> {
  const event = await getEvent(TOURNAMENT_ID);
  const id = rsvpDocumentId(TOURNAMENT_ID, documentIdSchema.parse(holderId));
  if (!await getAppwriteDocument<TicketRow>(collections.rsvps, id)) {
    await allocateSeat(event, TOURNAMENT_ID, holderId, { status: "confirmed", ...fields });
    return;
  }
  await updateAppwriteDocument(collections.rsvps, id, { status: "confirmed", amount: fields.amount ?? null, paymentStatus: fields.paymentStatus ?? null, paymentRef: fields.paymentRef });
}

/** Takes back a tournament seat whose registration was removed, unless its player has checked in. */
export async function releaseTournamentSeat(holderId: string): Promise<void> {
  if (await getAppwriteDocument(collections.checkins, checkInDocumentId(TOURNAMENT_ID, holderId))) return;
  await deleteIfPresent(collections.rsvps, rsvpDocumentId(TOURNAMENT_ID, holderId));
}

/** Gives back the unpaid holds a member took for friends on an earlier checkout that are not in this one. */
export async function releaseFriendHolds(eventId: string, buyerId: string, keepHolderIds: string[]): Promise<void> {
  const prefix = `${friendRef(buyerId)}:`;
  const rows = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId)]);
  await Promise.all(rows.filter(row => row.status === "pending" && row.paymentStatus !== "paid" && row.paymentRef?.startsWith(prefix) && !keepHolderIds.includes(row.userId))
    .map(row => deleteIfPresent(collections.rsvps, row.$id)));
}

export async function cancelRsvp(userId: string, eventId: string): Promise<void> {
  documentIdSchema.parse(userId);
  const event = await getEvent(eventId, false);
  // Cancellation is allowed for cancelled events but never erases verified attendance.
  const checkedIn = await getAppwriteDocument<Row<CheckIn>>(collections.checkins, checkInDocumentId(eventId, userId));
  if (checkedIn) throw new HttpError(409, "ALREADY_CHECKED_IN", "You have already checked in to this event");
  // Deleting a paid ticket would erase the payment record; refunds go through the organizer.
  // A ticket a discount code made free took no money, so it can be given back (and the code's use with it).
  const row = await getAppwriteDocument<TicketRow>(collections.rsvps, rsvpDocumentId(eventId, userId));
  if (eventId === TOURNAMENT_ID && row?.status === "confirmed" && row.paymentStatus !== "gift") {
    throw new HttpError(409, "TICKET_PAID", "Contact the organizer to change or cancel a tournament registration.");
  }
  if (row?.paymentStatus === "paid" && !isFreeWithCode(row)) {
    throw new HttpError(409, "TICKET_PAID", "This ticket is paid for. Contact the organizer about a refund.");
  }
  if (event.status !== "cancelled" && Date.now() >= eventWindow(event).start) {
    throw new HttpError(409, "EVENT_STARTED", "This event has already started");
  }
  await deleteIfPresent(collections.rsvps, rsvpDocumentId(eventId, userId));
}

/**
 * The only way a paid event's ticket is confirmed: marks the hold (or an older pay-at-venue ticket)
 * paid and confirmed. Call only with a payment the gateway itself confirmed server to server
 * (lib/services/ticket-payments.ts). Idempotent for the same paymentRef; the amount must match the
 * held ticket. A 404/409 here means the money arrived but no ticket can take it: refund it.
 */
export async function confirmTicketPayment(eventId: string, userId: string, amount: number, paymentRef: string, paidTags?: string): Promise<RSVP> {
  const id = rsvpDocumentId(documentIdSchema.parse(eventId), documentIdSchema.parse(userId));
  const ref = paymentRef.slice(0, 128);
  let ticket = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (!ticket) {
    // The hold ran out and its seat was released, or the member cancelled while paying. The money
    // arrived, so issue the ticket if a seat is free.
    await allocateSeat(await getEvent(eventId), eventId, userId, { status: "confirmed", amount, paymentStatus: "paid", paymentRef: `${ref}${paidTags ?? ""}`.slice(0, 128) });
    ticket = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  }
  if (!ticket?.amount || (ticket.status !== "confirmed" && ticket.status !== "pending")) throw new HttpError(404, "TICKET_NOT_FOUND", "No ticket is awaiting payment");
  // A payment for a price the hold had before the member switched type or applied a code (the payment was
  // still going through): it names the type and coupon it was priced for, so the hold becomes that ticket.
  // It counts only if the amount is what that type and coupon cost: anything else is refunded.
  const repricedWhilePaying = ticket.amount !== amount && ticket.status === "pending" && ticket.paymentStatus !== "paid" && paidTags !== undefined
    && amount === await taggedPrice(eventId, paidTags);
  if (ticket.amount !== amount && !repricedWhilePaying) throw new HttpError(409, "AMOUNT_MISMATCH", "The payment does not match the ticket price");
  if (ticket.paymentStatus === "paid") {
    if (ticket.paymentRef === ref || ticket.paymentRef?.startsWith(`${ref};`)) return rsvpDto(ticket);
    throw new HttpError(409, "DUPLICATE_PAYMENT", "This ticket was already paid for");
  }
  // The hold's ticket type and coupon stay on the paid ticket, so the guest list shows the type and the
  // coupon keeps counting against its limit.
  const paidRef = `${ref}${paidTags ?? ticketRefTags(ticket.paymentRef)}`.slice(0, 128);
  await updateAppwriteDocument(collections.rsvps, id, { status: "confirmed", paymentStatus: "paid", paymentRef: paidRef, amount });
  return rsvpDto({ ...ticket, status: "confirmed", paymentStatus: "paid", paymentRef: paidRef, amount });
}

/** What a ticket of these tags (";t=<type>;c=<coupon>") costs now, in paise; NaN when they name nothing on sale. */
async function taggedPrice(eventId: string, tags: string): Promise<number> {
  try {
    const event = await getEvent(eventId, false);
    const full = ticketPrice(event, tierIdOf(tags)).amount;
    const couponId = couponIdOf(tags);
    if (!couponId) return full;
    const coupon = storedCouponsOf(eventPayload(event)).find(item => item.id === couponId);
    return coupon ? discountedPrice(full, coupon) : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

function secret(): string {
  const value = process.env.APPWRITE_CHECKIN_SECRET;
  if (!value || value.length < 32 || value === process.env.APPWRITE_KEY) {
    throw new HttpError(503, "CHECKIN_NOT_CONFIGURED", "Check-in is not configured");
  }
  return value;
}

const fitnessIdSchema = z.string().regex(/^NF-[A-F0-9]{16}$/);
const tokenSchema = z.object({ v: z.literal(1), purpose: z.literal("participant-checkin"), fitnessId: fitnessIdSchema, iat: z.number().int().nonnegative(), exp: z.number().int().positive() }).strict();
interface FitnessIdRecord { userId: string; publicId: string; status: string; }
export const CHECKIN_TOKEN_TTL = 15 * 60_000;

/*
 * The participant QR's code: the .fit ID and its expiry, signed with an HMAC cut to 128 bits, written in
 * base32 so the QR packs it in alphanumeric mode. 47 characters make a 29×29 QR (version 3, like a guest
 * pass) that desk cameras read at arm's length. The first format, signed JSON of about 200 characters, made
 * a 57×57 QR the desk had to zoom into; it is still accepted, so a QR opened before the switch still scans.
 */
const COMPACT_TOKEN = /^[A-Z2-7]{47}$/;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const COMPACT_VERSION = 2;

function toBase32(bytes: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

function fromBase32(text: string): Buffer {
  const bytes: number[] = [];
  let bits = 0, value = 0;
  for (const char of text) {
    value = (value << 5) | BASE32.indexOf(char); bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}

/** Version byte, the .fit ID's 8 bytes and the expiry in seconds: what the compact code signs. */
const compactSignature = (body: Buffer) => createHmac("sha256", secret()).update("participant-checkin:v2:").update(body).digest().subarray(0, 16);

function compactToken(fitnessId: string, expSeconds: number): string {
  const body = Buffer.alloc(13);
  body[0] = COMPACT_VERSION;
  Buffer.from(fitnessId.slice(3), "hex").copy(body, 1);
  body.writeUInt32BE(expSeconds, 9);
  return toBase32(Buffer.concat([body, compactSignature(body)]));
}

function decodeCompactToken(token: string): { fitnessId: string; exp: number } {
  const bytes = fromBase32(token);
  // One spelling per code: the unused trailing bits must be zero.
  if (bytes.length !== 29 || toBase32(bytes) !== token || bytes[0] !== COMPACT_VERSION) throw new HttpError(400, "CHECKIN_TOKEN_INVALID", "Check-in code is invalid");
  const body = bytes.subarray(0, 13);
  if (!timingSafeEqual(bytes.subarray(13), compactSignature(body))) throw new HttpError(400, "CHECKIN_TOKEN_INVALID", "Check-in code is invalid");
  const exp = body.readUInt32BE(9) * 1000;
  // Never a longer life than the server issues.
  if (exp > Date.now() + CHECKIN_TOKEN_TTL + 60_000) throw new HttpError(400, "CHECKIN_TOKEN_INVALID", "Check-in code is invalid");
  return { fitnessId: `NF-${body.subarray(1, 9).toString("hex").toUpperCase()}`, exp };
}

export function isAdminUser(user: Pick<AuthUser, "labels">): boolean {
  return user.labels?.includes("admin") === true;
}

/** Whether an account runs an event: an admin, one of the event's organizers, or an organizer of its club. */
export async function managesEvent(user: Pick<AuthUser, "id" | "labels">, event: { organizerIds: string[]; communitySlug?: string }): Promise<boolean> {
  if (isAdminUser(user) || event.organizerIds.includes(user.id)) return true;
  return (await clubOrganizerIds(event.communitySlug)).includes(user.id);
}

export async function canManageEvent(user: Pick<AuthUser, "id" | "labels">, eventId: string): Promise<boolean> {
  const event = await getEvent(eventId);
  return managesEvent(user, { organizerIds: organizerIdsOf(event), communitySlug: event.communitySlug });
}

function validateCheckInEvent(event: EventRecord): { opensAt: number; closesAt: number } {
  if (typeof event.title !== "string" || !event.title.trim() || typeof event.activityId !== "string" || !event.activityId.trim()) {
    throw new HttpError(409, "EVENT_DATA_INVALID", "This event is missing details required to record attendance");
  }
  return eventWindow(event);
}

/** Issued only for the authenticated owner; privacy/public-profile settings do not govern attendance. */
export async function createParticipantCheckInToken(userId: string): Promise<{ token: string; expiresAt: string }> {
  documentIdSchema.parse(userId);
  const identity = await getAppwriteDocument<FitnessIdRecord>(collections.fitnessIds, userId);
  if (!identity || identity.userId !== userId || identity.status !== "active" || !fitnessIdSchema.safeParse(identity.publicId).success) {
    throw new HttpError(409, "FITNESS_ID_UNAVAILABLE", "Your active .fit ID could not be found. Sign in again to finish account setup.");
  }
  // No account ID, contact details, profile settings or private history in the QR: the .fit ID and expiry only.
  const expSeconds = Math.floor((Date.now() + CHECKIN_TOKEN_TTL) / 1000);
  return { token: compactToken(identity.publicId, expSeconds), expiresAt: new Date(expSeconds * 1000).toISOString() };
}

function decodeSignedToken(token: string): { fitnessId: string; exp: number } {
  if (COMPACT_TOKEN.test(token)) return decodeCompactToken(token);
  if (token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new HttpError(400, "CHECKIN_TOKEN_INVALID", "Check-in code is invalid");
  }
  const [payload, signature] = token.split(".");
  const expected = createHmac("sha256", secret()).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new HttpError(400, "CHECKIN_TOKEN_INVALID", "Check-in code is invalid");
  }
  try {
    const parsed = tokenSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (parsed.exp <= parsed.iat || parsed.exp - parsed.iat > CHECKIN_TOKEN_TTL || parsed.iat > Date.now()) throw new Error("Invalid interval");
    return parsed;
  } catch {
    throw new HttpError(400, "CHECKIN_TOKEN_INVALID", "Check-in code is invalid");
  }
}

export function verifyParticipantCheckInToken(token: string) {
  const parsed = decodeSignedToken(token);
  if (parsed.exp <= Date.now()) throw new HttpError(410, "CHECKIN_TOKEN_EXPIRED", "This participant QR has expired. Ask the participant to refresh their check-in QR.");
  return parsed;
}

/**
 * `fresh`: attendance was recorded just now, so the passport record almost never exists yet: it is created
 * straight away, one database trip instead of two. A record that does exist (a lost race) falls through to
 * the repair below.
 */
async function ensureVerifiedParticipation(userId: string, event: AppwriteDocument<EventRecord>, checkin: CheckIn, fresh = false): Promise<void> {
  const id = participationDocumentId(event.$id, userId);
  const data = {
    userId, eventId: event.$id, activityId: event.activityId, title: event.title.slice(0, 200),
    occurredAt: checkin.timestamp, source: "organizer_checkin", status: "verified",
  } satisfies Row<Participation>;
  try {
    if (fresh) {
      try {
        await createAppwriteDocument<Row<Participation>>(collections.participations, data, id, userDocumentPermissions(userId));
        return;
      } catch (error) {
        if (!isCode(error, 409)) throw error;
      }
    }
    const existing = await getAppwriteDocument<Row<Participation>>(collections.participations, id);
    if (existing) {
      if (existing.status !== "verified" || existing.source !== "organizer_checkin" || existing.occurredAt !== checkin.timestamp) {
        await updateAppwriteDocument<Row<Participation>>(collections.participations, id, data);
      }
      return;
    }
    await createAppwriteDocument<Row<Participation>>(collections.participations, data, id, userDocumentPermissions(userId));
  } catch {
    // Do not roll back the trusted attendance record; retries repair the second write.
    throw new HttpError(503, "PARTICIPATION_REPAIR_REQUIRED", "Attendance was recorded, but the passport update was interrupted. Scan the same participant again to finish the update; do not create another attendance record.");
  }
}

/** Administrator recovery only: derives history from an existing trusted check-in, never creates attendance. */
export async function repairRecordedCheckIn(actor: Pick<AuthUser, "id" | "labels">, eventId: string, userId: string): Promise<void> {
  if (!isAdminUser(actor)) throw new HttpError(403, "ADMIN_REQUIRED", "Administrator access is required");
  documentIdSchema.parse(userId);
  if (isGuestHolder(userId)) throw new HttpError(409, "GUEST_NO_PASSPORT", "Guests without an account have no passport to repair");
  const event = await getEvent(eventId, false);
  validateCheckInEvent(event);
  const recorded = await getAppwriteDocument<Row<CheckIn>>(collections.checkins, checkInDocumentId(eventId, userId));
  if (!recorded || recorded.eventId !== eventId || recorded.userId !== userId) throw new HttpError(404, "CHECKIN_NOT_FOUND", "No trusted attendance exists to repair");
  await ensureVerifiedParticipation(userId, event, checkinDto(recorded));
}

async function getOperatedEvent(operator: Pick<AuthUser, "id" | "labels">, eventId: string) {
  documentIdSchema.parse(operator.id);
  const event = await getEvent(eventId, false);
  if (!(await managesEvent(operator, { organizerIds: organizerIdsOf(event), communitySlug: event.communitySlug }))) {
    throw new HttpError(403, "ORGANIZER_REQUIRED", "Only this event’s assigned operator or an administrator can check in participants");
  }
  return event;
}

/**
 * A spot whose price is still due (booked to pay on WhatsApp, not yet marked paid) isn't let in: the desk says
 * so, collects, and marks it paid on the guest list. Every scan reads the ticket afresh, so the next scan after
 * that checks them in. Gift spots and free RSVPs have nothing to pay.
 */
function requirePaid(rsvp: Pick<RSVP, "amount" | "paymentStatus">, who: string): void {
  if (rsvp.amount && rsvp.paymentStatus !== "paid") {
    throw new HttpError(402, "PAYMENT_DUE", `${who} hasn’t paid ${formatInr(rsvp.amount)} for this session yet. Collect it, then tap Collected to check them in.`, undefined, { amountDue: rsvp.amount, name: who });
  }
}

const isRental = (event: EventRecord) => Boolean((eventPayload(event) as { rental?: unknown }).rental);
const slotTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

/**
 * A turf slot is sold online to one group, so its desk never adds anyone: no walk-ins, gifts or lapsed payments,
 * which could let two groups in. Someone booked on another slot there is told which one (slots run back to back,
 * and several desks are open at once). Slot ids are turf-<venue>-YYYYMMDD-HHMM (lib/services/turf.ts).
 */
async function refuseWithoutSlot(event: AppwriteDocument<EventRecord>, userId: string, who: string): Promise<never> {
  const venue = event.$id.slice(0, event.$id.indexOf("-", 5) + 1);
  const rows = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("userId", userId), Query.equal("status", "confirmed")]);
  const other = rows.map(row => row.eventId.startsWith(venue) ? /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(row.eventId) : null)
    .map(part => part ? Date.parse(`${part[1]}-${part[2]}-${part[3]}T${part[4]}:${part[5]}:00+05:30`) : NaN)
    .filter(start => start + TURF_SLOT_MINUTES * 60_000 > Date.now()).sort((a, b) => a - b)[0];
  throw new HttpError(403, "SLOT_NOT_BOOKED", other ? `${who} is booked for ${slotTime.format(other)}. Check them in on that slot.` : `${who} hasn’t booked this slot.`);
}

/** A ticket the desk was paid for in hand. Like the guest list's Mark paid, only its payment status changes. */
async function collectAtDesk(ticket: RSVP, collected: number): Promise<RSVP> {
  if (collected !== ticket.amount) {
    throw new HttpError(409, "AMOUNT_MISMATCH", `Their ticket is ${formatInr(ticket.amount ?? 0)}. Collect that, then check them in.`);
  }
  await updateAppwriteDocument(collections.rsvps, ticket.id, { paymentStatus: "paid" });
  return { ...ticket, paymentStatus: "paid" };
}

/**
 * A walk-in the desk registers: a confirmed spot, paid in hand when it has a price (sessions taking late
 * sign-ups), or free as the organizer's gift (any session: a gifted spot on the guest list, "Gift (at the desk)").
 */
async function registerAtDesk(operator: Pick<AuthUser, "id">, event: AppwriteDocument<EventRecord>, userId: string, collected: number | undefined, closesAt: number, gift = false): Promise<RSVP> {
  const pricing = eventPricing(event);
  if (gift) {
    const rsvp = await allocateSeat(event, event.$id, userId, { status: "confirmed", paymentStatus: "gift", paymentRef: `gift:${DESK_GIFT}` }, closesAt);
    if (rsvp?.status !== "confirmed") throw new HttpError(409, "RETRY_REQUIRED", "Their spot changed a moment ago. Scan them again.");
    return rsvp;
  }
  const fields = pricing.kind === "paid"
    ? { status: "confirmed" as const, amount: pricing.amount, paymentStatus: "paid" as const, paymentRef: `desk:${operator.id}` }
    : { status: "confirmed" as const };
  if (pricing.kind === "paid" && collected !== pricing.amount) {
    throw new HttpError(409, "PRICE_CHANGED", `This session is ${pricing.label}. Collect that, then register them.`);
  }
  const rsvp = await allocateSeat(event, event.$id, userId, fields, closesAt);
  if (rsvp?.status !== "confirmed") throw new HttpError(409, "RETRY_REQUIRED", "Their spot changed a moment ago. Scan them again.");
  return rsvp;
}

/** Operator-scanned attendance. Possessing a participant QR never authorizes its holder to write attendance. */
export async function checkInParticipant(organizer: Pick<AuthUser, "id" | "labels">, eventId: string, token: string, desk: DeskAction = {}) {
  const event = await getOperatedEvent(organizer, eventId);
  const window = validateCheckInEvent(event);
  const payload = decodeSignedToken(token);
  const identities = await listAppwriteDocuments<FitnessIdRecord>(collections.fitnessIds, [Query.equal("publicId", payload.fitnessId), Query.limit(1)]);
  const identity = identities[0];
  if (!identity || identity.status !== "active" || identity.publicId !== payload.fitnessId) {
    throw new HttpError(403, "FITNESS_ID_UNAVAILABLE", "This participant’s .fit ID is not active");
  }
  const userId = documentIdSchema.parse(identity.userId);
  return checkInResolvedMember(organizer, event, window, userId, desk, () => { verifyParticipantCheckInToken(token); }, "organizer_qr");
}

/**
 * Checks in a member the desk identified by their offline .fit pass (NF-PASS, lib/community/offline.ts), which the
 * caller has already verified (signature, validity, revocation, device proof). The same desk rules as a QR scan.
 */
export async function checkInMemberById(organizer: Pick<AuthUser, "id" | "labels">, eventId: string, userId: string, desk: DeskAction = {}) {
  const event = await getOperatedEvent(organizer, eventId);
  const window = validateCheckInEvent(event);
  return checkInResolvedMember(organizer, event, window, documentIdSchema.parse(userId), desk, () => undefined, "organizer_pass");
}

async function checkInResolvedMember(organizer: Pick<AuthUser, "id" | "labels">, event: AppwriteDocument<EventRecord>, window: { opensAt: number; closesAt: number }, userId: string, desk: DeskAction, assertFresh: () => void, method: string) {
  const id = checkInDocumentId(event.$id, userId);
  // Independent reads, all at once: each is a full database round trip, and they were most of a scan's wait.
  const [member, profile, existing, rsvp] = await Promise.all([
    getAdminServices().users.get({ userId }),
    getAppwriteDocument<{ displayName?: string }>(collections.profiles, userId),
    getAppwriteDocument<Row<CheckIn>>(collections.checkins, id),
    getUserRsvp(event.$id, userId),
  ]);
  if (!member.status) throw new HttpError(403, "MEMBER_UNAVAILABLE", "This participant’s account is not active");
  const displayName = profile?.displayName?.trim().slice(0, 120) || "NOIDA.FIT member";
  if (existing) {
    if (existing.userId !== userId || existing.eventId !== event.$id) throw new HttpError(409, "CHECKIN_DATA_INVALID", "The stored attendance needs administrator review");
    // A validly signed, expired identity QR can repair prior trusted attendance,
    // even after cancellation. It can never mint new attendance or alter its time.
    const checkin = checkinDto(existing);
    await ensureVerifiedParticipation(userId, event, checkin);
    return { eventId: event.$id, displayName, checkedInAt: checkin.timestamp, alreadyCheckedIn: true };
  }
  assertFresh();
  if (event.status !== "published") throw new HttpError(409, "EVENT_UNAVAILABLE", "This event is not available for new check-ins");
  const now = Date.now();
  if (now < window.opensAt || now >= window.closesAt) throw new HttpError(409, "CHECKIN_CLOSED", "Check-in is outside the event window");
  // The participant showed this card to the desk, so naming them here reveals nothing new.
  // What this scan actually did, so the desk never reports a payment or registration that didn't happen here.
  const did = { registered: false, gifted: false, collected: undefined as number | undefined };
  let ticket = rsvp?.status === "confirmed" ? rsvp : null;
  if (!ticket && isRental(event)) return refuseWithoutSlot(event, userId, displayName);
  if (rsvp?.status === "pending") {
    // A seat held while they paid online, never confirmed: take the price in hand, or let them in as a gift.
    if (!desk.register || (!desk.gift && desk.collected === undefined)) {
      throw new HttpError(403, "PAYMENT_PENDING", `${displayName} started paying online but it didn’t go through.${rsvp.amount ? ` Collect ${formatInr(rsvp.amount)} to confirm their spot, or` : ""} let them in free as a gift.`, undefined, { price: rsvp.amount ?? 0, gift: true, name: displayName });
    }
    ticket = await confirmHoldAtDesk(organizer, event.$id, userId, desk.gift === true ? undefined : desk.collected);
    Object.assign(did, desk.gift ? { registered: true, gifted: true } : { registered: true, collected: desk.collected });
  }
  if (!ticket) {
    // Anyone not on the list can be let in free as the organizer's gift; a session taking late sign-ups can also
    // register them paid in hand.
    const late = allowsLateSignup(event);
    if (!desk.register || (!desk.gift && !late)) {
      const pricing = eventPricing(event);
      const paid = late && pricing.kind === "paid";
      throw new HttpError(403, late ? "NOT_REGISTERED" : "RSVP_REQUIRED", `${displayName} isn’t on the guest list.${paid ? ` Collect ${pricing.label} to register them, or let them in free as a gift.` : " Register them free as a gift to check them in."}`, undefined, { price: paid ? pricing.amount : 0, gift: true, name: displayName });
    }
    ticket = await registerAtDesk(organizer, event, userId, desk.collected, window.closesAt, desk.gift === true);
    Object.assign(did, desk.gift ? { registered: true, gifted: true } : { registered: true, collected: eventPricing(event).kind === "paid" ? desk.collected : undefined });
  } else if (!did.registered && desk.collected !== undefined && ticket.amount && ticket.paymentStatus !== "paid") {
    ticket = await collectAtDesk(ticket, desk.collected);
    did.collected = desk.collected;
  }
  requirePaid(ticket, displayName);
  const checkin = checkinDto(await createOnce<Row<CheckIn>>(collections.checkins, id, {
    eventId: event.$id, userId, timestamp: new Date().toISOString(), verificationMethod: method,
  }, userId));
  await ensureVerifiedParticipation(userId, event, checkin, true);
  return { eventId: event.$id, displayName, checkedInAt: checkin.timestamp, alreadyCheckedIn: false, ...(did.registered ? { registered: true } : {}), ...(did.gifted ? { gifted: true } : {}), ...(did.collected !== undefined ? { collected: did.collected } : {}) };
}

/**
 * A seat held for an online payment that never went through, confirmed at the desk: paid in hand (the hold's
 * price, exactly) or free as the organizer's gift. Re-read first: a payment that just landed wins.
 */
async function confirmHoldAtDesk(operator: Pick<AuthUser, "id">, eventId: string, userId: string, collected: number | undefined): Promise<RSVP> {
  const id = rsvpDocumentId(eventId, userId);
  const row = await getAppwriteDocument<TicketRow>(collections.rsvps, id);
  if (!row) throw new HttpError(409, "RETRY_REQUIRED", "Their spot changed a moment ago. Scan them again.");
  if (row.status === "confirmed") return rsvpDto(row);
  const fields: Partial<TicketRow> = collected === undefined
    ? { status: "confirmed", paymentStatus: "gift", amount: null as unknown as undefined, paymentRef: `gift:${DESK_GIFT}` }
    : { status: "confirmed", paymentStatus: "paid", paymentRef: `desk:${operator.id}${ticketRefTags(row.paymentRef)}`.slice(0, 128) };
  if (collected !== undefined && collected !== row.amount) throw new HttpError(409, "AMOUNT_MISMATCH", `Their ticket is ${formatInr(row.amount ?? 0)}. Collect that, then check them in.`);
  await updateAppwriteDocument(collections.rsvps, id, fields);
  return rsvpDto({ ...row, ...fields });
}

/**
 * Checks in a guest who claimed a gift spot without an account, from their guest pass (lib/services/gifts.ts).
 * The same rules as a member: this event's operator or an admin, inside the check-in window, with a confirmed
 * spot, paid if it has a price. A guest has no .fit ID, so no passport record follows. `pass` resolves to the
 * seat holder and the name on the pass, or null for a pass that isn't for this event. It is read while the
 * operator is authorized, to save the desk a round trip; an authorization failure still wins, and nothing about
 * the pass is used until it passes.
 */
export async function checkInGuestHolder(operator: Pick<AuthUser, "id" | "labels">, eventId: string, pass: Promise<{ holderId: string; name: string } | null>, collected?: number) {
  const [operated, read] = await Promise.allSettled([getOperatedEvent(operator, eventId), pass]);
  if (operated.status === "rejected") throw operated.reason;
  if (read.status === "rejected") throw read.reason;
  const event = operated.value;
  const window = validateCheckInEvent(event);
  const holderId = read.value?.holderId, name = read.value?.name || "This guest";
  if (!holderId || !isGuestHolder(holderId)) throw new HttpError(403, "RSVP_REQUIRED", "This guest pass isn’t for this session");
  const id = checkInDocumentId(event.$id, holderId);
  const [existing, rsvp] = await Promise.all([getAppwriteDocument<Row<CheckIn>>(collections.checkins, id), getUserRsvp(event.$id, holderId)]);
  if (existing) return { eventId: event.$id, checkedInAt: existing.timestamp, alreadyCheckedIn: true };
  if (event.status !== "published") throw new HttpError(409, "EVENT_UNAVAILABLE", "This event is not available for new check-ins");
  const now = Date.now();
  if (now < window.opensAt || now >= window.closesAt) throw new HttpError(409, "CHECKIN_CLOSED", "Check-in is outside the event window");
  if (rsvp?.status !== "confirmed") throw new HttpError(403, "RSVP_REQUIRED", "This guest’s spot is no longer on the list for this session");
  const collecting = collected !== undefined && Boolean(rsvp.amount) && rsvp.paymentStatus !== "paid";
  const ticket = collecting ? await collectAtDesk(rsvp, collected!) : rsvp;
  requirePaid(ticket, name);
  const checkin = await createOnce<Row<CheckIn>>(collections.checkins, id, {
    eventId: event.$id, userId: holderId, timestamp: new Date().toISOString(), verificationMethod: "guest_pass",
  }, holderId);
  return { eventId: event.$id, checkedInAt: checkin.timestamp, alreadyCheckedIn: false, ...(collecting ? { collected } : {}) };
}

// ---- Offline check-in (the scanner verified with no signal and uploads later: lib/community/offline.ts) ----

/** How far outside the check-in window an offline scan's time may fall (the scanner's clock can drift). */
export const OFFLINE_WINDOW_SLACK_MS = 15 * 60_000;

export type OfflineOutcome =
  | { status: "accepted" | "duplicate"; checkedInAt: string; amountDue?: number }
  | { status: "rejected" | "needs_review"; code: string; amountDue?: number };

/** An event the operator runs, for the batch upload (403 ORGANIZER_REQUIRED, 404 EVENT_NOT_FOUND otherwise). */
export async function getOperatedEventForBatch(operator: Pick<AuthUser, "id" | "labels">, eventId: string) {
  const event = await getOperatedEvent(operator, eventId);
  return { event, window: validateCheckInEvent(event) };
}

/** The seat holder for a spot number on the guest list, or null. */
export async function holderBySeat(eventId: string, seatNumber: number): Promise<string | null> {
  const [row] = await listAppwriteDocuments<TicketRow>(collections.rsvps, [Query.equal("eventId", eventId), Query.equal("seatNumber", seatNumber), Query.limit(1)]);
  return row && row.status === "confirmed" ? row.userId : null;
}

const outcomeOf = (error: unknown): OfflineOutcome | null => {
  if (!(error instanceof HttpError)) return null;
  if (error.code === "EVENT_FULL" || error.code === "RETRY_REQUIRED") return { status: "needs_review", code: "EVENT_FULL" };
  return { status: "rejected", code: error.code };
};

/**
 * One scan from an offline scanner, re-checked on the server at the time it was scanned (`at`, ms, already
 * adjusted for the scanner's clock). The scanner's verdict is only a hint; the conflict rules decide: a scan outside
 * the window (± 15 min) is rejected, an existing check-in keeps the earliest time, a walk-in who can't get a spot
 * or an unpaid ticket with nothing collected needs the organizer's review, and a different amount collected is
 * accepted with the difference reported. One check-in per member per event, as online.
 */
export async function offlineCheckIn(
  operator: Pick<AuthUser, "id">, event: AppwriteDocument<EventRecord>, window: { opensAt: number; closesAt: number },
  holderId: string, at: number, desk: DeskAction, method: string,
): Promise<OfflineOutcome> {
  if (at < window.opensAt - OFFLINE_WINDOW_SLACK_MS || at > window.closesAt + OFFLINE_WINDOW_SLACK_MS) return { status: "rejected", code: "CHECKIN_CLOSED" };
  const id = checkInDocumentId(event.$id, holderId);
  const [existing, rsvp] = await Promise.all([getAppwriteDocument<Row<CheckIn>>(collections.checkins, id), getUserRsvp(event.$id, holderId)]);
  const timestamp = new Date(at).toISOString();
  if (existing) {
    let checkedInAt = existing.timestamp;
    if (Date.parse(timestamp) < Date.parse(existing.timestamp)) {
      checkedInAt = timestamp;
      await updateAppwriteDocument(collections.checkins, id, { timestamp });
      if (!isGuestHolder(holderId)) await ensureVerifiedParticipation(holderId, event, { ...checkinDto(existing), timestamp });
    }
    return { status: "duplicate", checkedInAt };
  }
  if (event.status !== "published") return { status: "rejected", code: "EVENT_UNAVAILABLE" };
  let amountDue: number | undefined;
  const short = (price: number, collected: number) => { if (price - collected > 0) amountDue = price - collected; };
  try {
    let ticket = rsvp?.status === "confirmed" ? rsvp : null;
    if (!ticket && isRental(event)) return { status: "rejected", code: "SLOT_NOT_BOOKED" };
    if (rsvp?.status === "pending") {
      if (!desk.gift && desk.collected === undefined) return { status: "needs_review", code: "PAYMENT_DUE", amountDue: rsvp.amount ?? 0 };
      ticket = await confirmHoldAtDesk(operator, event.$id, holderId, desk.gift ? undefined : rsvp.amount);
      if (!desk.gift) short(rsvp.amount ?? 0, desk.collected!);
    }
    if (!ticket) {
      const late = allowsLateSignup(event);
      if ((!desk.register && !desk.gift) || (!desk.gift && !late)) return { status: "rejected", code: late ? "NOT_REGISTERED" : "RSVP_REQUIRED" };
      const pricing = eventPricing(event);
      if (!desk.gift && pricing.kind === "paid") {
        if (desk.collected === undefined) return { status: "needs_review", code: "PAYMENT_DUE", amountDue: pricing.amount };
        ticket = await registerAtDesk(operator, event, holderId, pricing.amount, Infinity);
        short(pricing.amount, desk.collected);
      } else {
        ticket = await registerAtDesk(operator, event, holderId, undefined, Infinity, desk.gift === true);
      }
    } else if (ticket.amount && ticket.paymentStatus !== "paid") {
      if (desk.collected === undefined) return { status: "needs_review", code: "PAYMENT_DUE", amountDue: ticket.amount };
      ticket = await collectAtDesk(ticket, ticket.amount);
      short(ticket.amount ?? 0, desk.collected);
    }
  } catch (error) {
    const outcome = outcomeOf(error);
    if (outcome) return outcome;
    throw error;
  }
  const checkin = checkinDto(await createOnce<Row<CheckIn>>(collections.checkins, id, { eventId: event.$id, userId: holderId, timestamp, verificationMethod: method }, holderId));
  if (!isGuestHolder(holderId)) await ensureVerifiedParticipation(holderId, event, checkin, true);
  return { status: "accepted", checkedInAt: checkin.timestamp, ...(amountDue ? { amountDue } : {}) };
}
