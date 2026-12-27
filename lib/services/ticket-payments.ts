import "server-only";

import { z } from "@/lib/zod";
import type { AuthUser } from "@/lib/auth";
import { HttpError } from "@/lib/http";
import { normalizeIndianMobile } from "@/lib/phone";
import { MAX_TICKET_RUPEES, PAID_TICKET_BOOKING } from "@/lib/pricing";
import { assertPayableEmail, assertPayuConfigured, isPayuConfigured, newTxnId, payuCheckoutForm, recentSuccessfulPayuTxnIds, verifyPayuTransaction, type PayuCheckoutForm } from "@/lib/payments/payu";
import { Query } from "node-appwrite";
import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments } from "@/lib/appwrite/database";
import { sendSpotConfirmedEmail, sendTicketPaidEmail } from "@/lib/services/booking-emails";
import { after } from "next/server";
import { couponIdOf } from "@/lib/coupons";
import { tierIdOf } from "@/lib/ticket-tiers";
import { claimOnce } from "@/lib/metrics";
import { isRegistrationId, registrationHasPayment, settleRegistration } from "@/lib/tournament/service";
import { cleanFriends, friendsSchema, holdFriendsForPayment } from "@/lib/services/friends";
import { confirmFreeTicket, confirmFriendSeats, confirmTicketPayment, documentIdSchema, friendSeatsForPayment, getTicketEvent, getUserRsvp, holdTicket, reserveTicket, type RSVP } from "@/lib/services/participation";

/** `amount` (paise) is the price the member confirmed: the page price for a new ticket, the issued price for a held one. */
export const ticketPaymentInputSchema = z.object({
  eventId: documentIdSchema,
  /** 0 only with a code that takes the whole price off: the ticket is then confirmed without PayU. */
  amount: z.number().int().nonnegative().max(MAX_TICKET_RUPEES * 100),
  phone: z.string().trim().max(20),
  /** A discount code the member applied; the amount is then the discounted price. */
  coupon: z.string().trim().max(40).optional(),
  /** The ticket type, for events that sell several. */
  tier: z.string().regex(/^[a-z0-9]{6}$/).optional(),
  /** Friends the member pays for with their own ticket (lib/services/friends.ts), each at the type's full price. */
  friends: friendsSchema.optional(),
}).strict().refine(input => input.amount > 0 || Boolean(input.coupon), { message: "Enter the ticket price", path: ["amount"] });

export const PAYU_RETURN_PATH = "/api/payments/payu/return";

/**
 * Holds the member's seat for TICKET_HOLD_MINUTES (status "pending", not yet a ticket) and returns the
 * signed form that takes them to PayU. The ticket is confirmed only when PayU confirms the payment
 * (settlePayuTransaction). A hold is charged at the price it was taken at; one left unpaid runs out
 * and its seat can go to someone else.
 */
/** A ticket a discount code made free, confirmed without PayU: the page shows it as booked. */
export interface FreeTicketResult { free: true; rsvp: RSVP }

export async function startTicketPayment(user: Pick<AuthUser, "id" | "name" | "email">, input: z.infer<typeof ticketPaymentInputSchema>, origin: string): Promise<PayuCheckoutForm | FreeTicketResult> {
  // A code that makes the ticket free needs no gateway, unless friends are paid for with it.
  const mayBeFree = input.amount === 0;
  const paysFriends = Boolean(input.friends?.length);
  if (!mayBeFree || paysFriends) assertPayuConfigured();
  const phone = normalizeIndianMobile(input.phone);
  if (!phone) throw new HttpError(400, "PHONE_INVALID", "Enter a 10-digit Indian mobile number");
  const event = await getTicketEvent(input.eventId);
  if (event.demo) throw new HttpError(409, "DEMO_EVENT", "This is a demo listing, so it can’t take a payment");
  // Before holding a seat for a payment PayU would refuse.
  if (!mayBeFree || paysFriends) assertPayableEmail(user.email);
  const friends = cleanFriends(input.friends ?? [], phone);
  const ticket = await holdTicket(user.id, input.eventId, input.amount, input.coupon || undefined, input.tier);
  if (ticket.paymentStatus === "paid") throw new HttpError(409, "TICKET_PAID", ticket.amount === 0 ? "You already have a ticket for this event" : "Your ticket is already paid for");
  // A ticket priced at nothing by a discount code is confirmed now; any other ticket without a price is a free RSVP.
  // (A hold shows no amount when it is 0; its coupon tag says a code priced it.)
  const free = !ticket.amount && ticket.status === "pending" && Boolean(couponIdOf(ticket.refTags));
  if (!ticket.amount && !free) throw new HttpError(409, "NO_TICKET_DUE", "You already have a free RSVP for this event");
  let member: RSVP | null = null;
  if (free) {
    // Its confirmation email comes from the booking-notices sweep, like any other free booking.
    member = await confirmFreeTicket(user.id, input.eventId);
    if (!friends.length) return { free: true, rsvp: member };
  }
  const txnid = newTxnId();
  // The friends' seats are held with this payment's ID, so settling it confirms them with the member's ticket.
  const friendsTotal = await holdFriendsForPayment(user.id, input.eventId, friends, txnid, tierIdOf(ticket.refTags));
  return payuCheckoutForm({
    txnid, amount: (free ? 0 : ticket.amount!) + friendsTotal, productinfo: friends.length ? `${event.title} x ${friends.length + 1}` : event.title, firstname: user.name, email: user.email, phone,
    returnUrl: `${origin}${PAYU_RETURN_PATH}`, eventId: input.eventId, userId: user.id,
    tierId: tierIdOf(ticket.refTags), couponId: couponIdOf(ticket.refTags),
  });
}

/** A spot booked to pay later: the price the member confirmed, and the name and WhatsApp number the payment link is for. */
export const ticketReservationInputSchema = z.object({
  eventId: documentIdSchema,
  amount: z.number().int().positive().max(MAX_TICKET_RUPEES * 100),
  name: z.string().max(200),
  phone: z.string().trim().max(20),
}).strict();

/** The name a member gives for their spot, as one line of plain text. */
function contactName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim();
}

/**
 * While online payment is off (PAID_TICKET_BOOKING is "whatsapp"), confirms the member's spot with its price
 * due (reserveTicket); the organizer sends the payment link to the WhatsApp number they give. A newly booked
 * spot is emailed to the member (best effort); a repeat tap on a spot they already hold sends nothing.
 * Demo listings never take a booking that asks for money.
 */
export async function reserveTicketOnWhatsapp(user: Pick<AuthUser, "id">, input: z.infer<typeof ticketReservationInputSchema>): Promise<RSVP> {
  if (PAID_TICKET_BOOKING !== "whatsapp") throw new HttpError(409, "PAY_ONLINE", "Tickets for this event are paid online. Reload the page to pay.");
  const phone = normalizeIndianMobile(input.phone);
  if (!phone) throw new HttpError(400, "PHONE_INVALID", "Enter a 10-digit Indian WhatsApp number");
  const name = contactName(input.name);
  if (name.length < 2) throw new HttpError(400, "NAME_REQUIRED", "Enter your name");
  const event = await getTicketEvent(input.eventId);
  if (event.demo) throw new HttpError(409, "DEMO_EVENT", "This is a demo listing, so it can’t take a booking");
  const before = await getUserRsvp(input.eventId, user.id);
  const rsvp = await reserveTicket(user.id, input.eventId, input.amount, { name, phone });
  if (before?.status !== "confirmed" && rsvp.status === "confirmed") await sendSpotConfirmedEmail(user.id, rsvp);
  return rsvp;
}

export type PaymentOutcome = "paid" | "failed" | "pending" | "refund";

/**
 * Applies a PayU transaction to its ticket, taking PayU's Verify Payment API (never the posted
 * fields) as the record. Safe to repeat: the return redirect and the webhook both call it.
 */
export async function settlePayuTransaction(txnid: string): Promise<{ outcome: PaymentOutcome; eventId?: string }> {
  const transaction = await verifyPayuTransaction(txnid);
  if (!transaction) return { outcome: "pending" };
  const { eventId, userId, mihpayid } = transaction;
  if (transaction.status !== "success") return { outcome: transaction.status === "failure" ? "failed" : "pending", eventId };
  try {
    if (!eventId || !userId) throw new HttpError(404, "TICKET_NOT_FOUND", "The payment names no ticket");
    // A tournament registration, not an event ticket.
    if (isRegistrationId(eventId)) {
      await settleRegistration(eventId, userId, transaction.amount, txnid, mihpayid);
      return { outcome: "paid", eventId };
    }
    const before = await getUserRsvp(eventId, userId).catch(() => null);
    const paymentRef = `payu:${txnid}:${mihpayid}`;
    // A payment can cover friends' tickets too: their held prices come off before the member's ticket is matched.
    const friends = await friendSeatsForPayment(eventId, userId, txnid, paymentRef);
    const friendsTotal = friends.reduce((sum, seat) => sum + (seat.amount ?? 0), 0);
    // Nothing left for the member's own ticket: a discount code made it free and it was confirmed when the payment started.
    const own = transaction.amount - friendsTotal;
    const ticket = own === 0 && before?.status === "confirmed" && before.amount === 0 ? before : await confirmTicketPayment(eventId, userId, own, paymentRef, transaction.tags);
    if (friends.length) await confirmFriendSeats(eventId, userId, txnid, paymentRef);
    // The ticket email goes once, when this payment first confirms it (the return page and webhook both settle).
    // The return page and the webhook can settle at the same moment: a one-time marker lets only one send it.
    if (before?.paymentStatus !== "paid") emailAfterResponse(async () => { if (await claimOnce(`ticket-email:${eventId}:${userId}`)) await sendTicketPaidEmail(userId, ticket); });
    return { outcome: "paid", eventId };
  } catch (error) {
    // 404/409: the money arrived but no ticket can take it. Anything else is transient; let the caller retry.
    const unsettleable = error instanceof z.ZodError || (error instanceof HttpError && (error.status === 404 || error.status === 409));
    if (!unsettleable) throw error;
    // No account details in logs: the PayU transaction's udf2 names the member.
    console.error("[PayU] Captured payment has no ticket to settle; refund it from the PayU dashboard", { txnid, mihpayid, eventId, code: error instanceof HttpError ? error.code : "INVALID_TICKET_REFERENCE" });
    return { outcome: "refund", eventId };
  }
}

/** At most this many unsettled payments are looked up per run (each is a PayU call); the rest wait for the next run. */
const RECONCILE_LIMIT = 25;

/**
 * The safety net for payments that never settled: the member's bank confirmed after they came back to the site
 * (so the return page saw it pending) and no webhook arrived. Every payment PayU reports as successful over the
 * last two days that no ticket records yet (no paymentRef "payu:<txnid>…") is settled, exactly as the return page
 * would: verified with PayU, ticket issued, ticket emailed. Run by the scheduler; safe to repeat.
 */
export async function reconcilePayuPayments(): Promise<{ checked: number; settled: number; pending: number; refund: number; failed: number }> {
  const result = { checked: 0, settled: 0, pending: 0, refund: 0, failed: 0 };
  if (!isPayuConfigured()) return result;
  const txnids = await recentSuccessfulPayuTxnIds(2);
  result.checked = txnids.length;
  let looked = 0;
  for (const txnid of txnids) {
    const ticketed = await listAppwriteDocuments<{ paymentRef?: string }>(appwriteCollections.rsvps, [Query.startsWith("paymentRef", `payu:${txnid}`), Query.limit(1)]).catch(() => null);
    if (ticketed === null || ticketed.length) continue;
    if (await registrationHasPayment(txnid) !== false) continue;
    if (++looked > RECONCILE_LIMIT) break;
    try {
      const { outcome } = await settlePayuTransaction(txnid);
      if (outcome === "paid") { result.settled += 1; console.info("[PayU] Reconciled a payment that had no ticket", { txnid }); }
      else if (outcome === "refund") result.refund += 1;
      else if (outcome === "failed") result.failed += 1;
      else result.pending += 1;
    } catch {
      result.pending += 1;
    }
  }
  return result;
}

/** Sends after the response where the request allows it (the buyer isn't kept waiting), else now. */
export function emailAfterResponse(task: () => Promise<unknown>): void {
  try { after(task); } catch { void task(); }
}
