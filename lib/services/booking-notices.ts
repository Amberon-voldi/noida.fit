import "server-only";

import { ID, Messaging, Users } from "node-appwrite";
import { appwriteCollections as collections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { appwriteErrorCause } from "@/lib/appwrite/errors";
import { getAdminClient } from "@/lib/appwrite/server";
import { friendWhatsAppLink, planBookingNotices, type BookingNoticePlan, type PlanGuestRow, type PlanTicketRow, type TicketNoticeKind } from "@/lib/booking-notice-plan";
import { indiaDateTime } from "@/lib/calendar";
import { isTableConfigured } from "@/lib/community/config";
import { pushToUser } from "@/lib/community/notify";
import { createRow, deleteRow, keyId, listRows } from "@/lib/community/store";
import { SITE_CONFIG } from "@/lib/config";
import { getUpcomingEvents } from "@/lib/data";
import { friendPassesEmail, spotConfirmedEmail, type FriendShare } from "@/lib/email/spot-confirmed";
import { buddyLink } from "@/lib/services/friends";
import { guestHolderId, isGuestPassesConfigured, withGuestTable } from "@/lib/services/gifts";
import { isGuestHolder, whatsappContactOf } from "@/lib/services/participation";
import { tierIdOf } from "@/lib/ticket-tiers";
import type { Event } from "@/types/event";

/** Emails per run, so a backlog (the first run sends to every upcoming ticket) drains over a few runs, not in one burst. */
export const MAX_NOTICE_EMAILS_PER_RUN = 40;

interface NoticeRow { kind: string; subjectId: string; userId: string; eventId: string; sentAt: string }

/**
 * Takes the one-time marker for a notice: true the first time, false once it has been sent. Without the table it
 * answers "untracked": the booking flow then emails as before, and the sweep doesn't run (it would repeat).
 */
export async function claimNotice(kind: TicketNoticeKind | "friend", subjectId: string, userId: string, eventId: string): Promise<boolean | "untracked"> {
  if (!isTableConfigured("bookingNotices")) return "untracked";
  const { created } = await createRow<NoticeRow>("bookingNotices", keyId("bn", kind, subjectId), { kind, subjectId, userId, eventId, sentAt: new Date().toISOString() });
  return created;
}

/** Gives a marker back when its send failed, so the next run tries again. */
export async function releaseNotice(kind: TicketNoticeKind | "friend", subjectId: string): Promise<void> {
  if (isTableConfigured("bookingNotices")) await deleteRow("bookingNotices", keyId("bn", kind, subjectId)).catch(() => undefined);
}

function dayOf(event: Event): string {
  try {
    return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(indiaDateTime(event.date, event.startTime));
  } catch {
    return event.date;
  }
}

function friendShares(event: Event, plan: BookingNoticePlan, passIds: Set<string>): FriendShare[] {
  const day = dayOf(event);
  return plan.friends.filter(friend => passIds.has(friend.passId)).map(friend => {
    const passUrl = `${SITE_CONFIG.url}/pass/${friend.passId}`;
    return { name: friend.name, ...(friend.seatNumber ? { seatNumber: friend.seatNumber } : {}), passUrl, whatsappUrl: friendWhatsAppLink(friend, { title: event.title, day, startTime: event.startTime, venueName: event.venueName }, passUrl) };
  });
}

/** One member's notices for one session: their confirmation (if not yet sent) and any friends' passes not yet sent. */
async function sendPlan(event: Event, plan: BookingNoticePlan, sentIds: Set<string>, now: number): Promise<boolean> {
  const owed = (kind: TicketNoticeKind | "friend", subjectId: string) => !sentIds.has(keyId("bn", kind, subjectId));
  const ticket = owed(plan.kind, plan.rsvpId) && await claimNotice(plan.kind, plan.rsvpId, plan.bookerId, event.id) === true;
  const passIds = new Set<string>();
  for (const friend of plan.friends) {
    if (owed("friend", friend.passId) && await claimNotice("friend", friend.passId, plan.bookerId, event.id) === true) passIds.add(friend.passId);
  }
  if (!ticket && !passIds.size) return false;
  try {
    const user = await new Users(getAdminClient()).get({ userId: plan.bookerId });
    const friends = friendShares(event, plan, passIds);
    const contact = plan.variant === "spot" ? whatsappContactOf(plan.paymentRef) : undefined;
    const tierName = event.tiers?.find(tier => tier.id === tierIdOf(plan.paymentRef))?.name;
    const email = ticket
      ? spotConfirmedEmail({
        event, seatNumber: plan.seatNumber, name: contact?.name || user.name || "there", phone: contact?.phone ?? "", amount: plan.amount ?? 0,
        paid: plan.variant === "paid", free: plan.variant === "free", ...(tierName ? { tierName } : {}), friends,
      })
      : friendPassesEmail({ event, name: user.name || "there", friends });
    await new Messaging(getAdminClient()).createEmail({ messageId: ID.unique(), subject: email.subject, content: email.html, users: [plan.bookerId], html: true });
    const body = ticket
      ? `You’re in for ${event.title}${friends.length ? `. Send your friends their passes` : ""}`
      : `Your friends’ passes for ${event.title} are ready to send`;
    await pushToUser(plan.bookerId, { body, path: `/event/${event.slug}` }, now).catch(() => undefined);
    return true;
  } catch (error) {
    if (ticket) await releaseNotice(plan.kind, plan.rsvpId);
    for (const passId of passIds) await releaseNotice("friend", passId);
    console.error("[booking-notice] Not sent; will retry", { cause: appwriteErrorCause(error) });
    return false;
  }
}

/**
 * Makes sure every member with a confirmed ticket for an upcoming session has had its confirmation (email, and a
 * push when they have the app), free sessions included, and that members who booked friends have each friend's
 * guest pass link to send on WhatsApp (friends give only a mobile number). Each goes once (the booking notices
 * table); the booking flow's own emails take the same markers, so nothing is sent twice. Run by the booking-nudges
 * scheduler every few minutes.
 */
export async function sendBookingNotices(now = Date.now()): Promise<{ checked: number; sent: number; skipped?: "untracked" }> {
  if (!isTableConfigured("bookingNotices")) return { checked: 0, sent: 0, skipped: "untracked" };
  const events = (await getUpcomingEvents()).filter(event => !event.demo);
  let checked = 0;
  let sent = 0;
  for (const event of events) {
    if (sent >= MAX_NOTICE_EMAILS_PER_RUN) break;
    const [rows, guests, sentRows] = await Promise.all([
      listAppwriteDocuments<PlanTicketRow>(collections.rsvps, [Query.equal("eventId", event.id), Query.equal("status", "confirmed")]),
      isGuestPassesConfigured()
        ? withGuestTable(table => listAppwriteDocuments<PlanGuestRow>(table, [Query.equal("eventId", event.id), Query.limit(500)])).catch(() => [] as PlanGuestRow[])
        : Promise.resolve([] as PlanGuestRow[]),
      // What's already gone for this session, in one read: only new tickets and passes are claimed below.
      listRows<NoticeRow>("bookingNotices", [Query.equal("eventId", event.id), Query.select(["kind"])]),
    ]);
    const sentIds = new Set(sentRows.map(row => row.$id));
    const plans = planBookingNotices(rows, guests, { isGuestHolder, holderOf: phone => guestHolderId(event.id, phone), buddyLinkOf: buddyLink });
    for (const plan of plans) {
      if (sent >= MAX_NOTICE_EMAILS_PER_RUN) break;
      checked += 1;
      if (await sendPlan(event, plan, sentIds, now)) sent += 1;
    }
  }
  return { checked, sent };
}
