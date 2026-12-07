import "server-only";

import { ID, Messaging, Users } from "node-appwrite";
import { appwriteCollections as collections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { appwriteErrorCause } from "@/lib/appwrite/errors";
import { getAdminClient } from "@/lib/appwrite/server";
import { getUpcomingEvents } from "@/lib/data";
import { finishBookingEmail } from "@/lib/email/finish-booking";
import { claimOnce } from "@/lib/metrics";
import { parseEventPrice, ticketHoldEndsAt } from "@/lib/pricing";
import { isGuestHolder } from "@/lib/services/participation";

/** A hold this old (minutes) whose payment hasn't confirmed gets one reminder, while it still has time left. */
export const NUDGE_AFTER_MINUTES = 8;
const NUDGE_BEFORE_END_MINUTES = 4;

interface HoldRow { $id: string; eventId: string; userId: string; status: string; amount?: number; paymentStatus?: string; paymentRef?: string; createdAt?: string }

/**
 * Emails members who started paying for a ticket and didn't finish while their seat is still held: once per
 * hold, NUDGE_AFTER_MINUTES after it was taken. Run every few minutes (the Worker's cron, or any scheduler
 * calling /api/cron/booking-nudges). Friends' seats and gift guests are skipped: the member who pays gets the reminder.
 */
export async function sendBookingNudges(now = Date.now()): Promise<{ checked: number; sent: number }> {
  const events = (await getUpcomingEvents()).filter(event => parseEventPrice(event.price).kind === "paid" && !event.demo);
  let checked = 0;
  let sent = 0;
  for (const event of events) {
    const rows = await listAppwriteDocuments<HoldRow>(collections.rsvps, [Query.equal("eventId", event.id)]);
    for (const row of rows) {
      if (row.status !== "pending" || !row.amount || row.paymentStatus === "paid" || isGuestHolder(row.userId) || !row.createdAt) continue;
      const taken = Date.parse(row.createdAt);
      const ends = ticketHoldEndsAt(row.createdAt);
      if (!(now - taken >= NUDGE_AFTER_MINUTES * 60_000) || !(ends - now >= NUDGE_BEFORE_END_MINUTES * 60_000)) continue;
      checked += 1;
      if (!(await claimOnce(`hold-nudge:${row.$id}:${row.createdAt}`))) continue;
      try {
        const user = await new Users(getAdminClient()).get({ userId: row.userId });
        const heldUntil = new Date(ends).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
        const email = finishBookingEmail({ event, name: user.name || "there", amount: row.amount, heldUntil });
        await new Messaging(getAdminClient()).createEmail({ messageId: ID.unique(), subject: email.subject, content: email.html, users: [row.userId], html: true });
        sent += 1;
      } catch (error) {
        console.error("[booking-nudge] Reminder not sent", { cause: appwriteErrorCause(error) });
      }
    }
  }
  return { checked, sent };
}
