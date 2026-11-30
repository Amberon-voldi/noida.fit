import { z } from "zod";
import { Query } from "node-appwrite";
import { HttpError, jsonError, jsonOk, readJson } from "@/lib/http";
import { requireAdminMutationUser } from "@/lib/admin/auth";
import { runAdminMutation } from "@/lib/admin/audit";
import { getAdminServices } from "@/lib/appwrite/server";
import { payuTxnIdFor, txnIdSchema } from "@/lib/payments/payu";
import { adminCheckIn, confirmTicketPayment, documentIdSchema } from "@/lib/services/participation";
import { listAppwriteDocuments } from "@/lib/appwrite/database";
import { appwriteCollections } from "@/lib/appwrite/config";
import { getEventRecord } from "@/lib/admin/content";
import { tiersOf } from "@/lib/ticket-tiers";
import { parseEventPrice } from "@/lib/pricing";
import { settlePayuTransaction } from "@/lib/services/ticket-payments";
import { sendTicketPaidEmail } from "@/lib/services/booking-emails";

export const runtime = "nodejs";

const lookupSchema = z.object({ payment: z.string().trim().min(5).max(40) }).strict();
/** Issue by hand, from the PayU dashboard: the buyer's account email, the event, the ticket type and the amount PayU captured. */
const manualSchema = lookupSchema.extend({
  /** The buyer: their account email, or their account ID. */
  email: z.string().trim().toLowerCase().email().max(200).optional(),
  userId: documentIdSchema.optional(),
  /** Also record that they were checked in at the event (at this time, ISO; default now). */
  checkIn: z.boolean().optional(),
  checkedInAt: z.string().datetime({ offset: true }).optional(),
  eventId: documentIdSchema,
  tier: z.string().regex(/^[a-z0-9]{6}$/).optional(),
  rupees: z.number().int().positive().max(100000),
  reason: z.string().trim().min(5).max(300),
}).strict();

/**
 * Settles a PayU payment that never reached the site (the buyer didn't come back and no webhook arrived).
 * `{ payment }`: our txnid (NF…) or the PayU ID; the server asks PayU for it and issues its ticket as the return
 * page would. Where PayU's lookups aren't enabled for the account, `{ payment, email, eventId, tier?, rupees,
 * reason }` issues the ticket the admin read off the PayU dashboard, audited, at a price the type must match.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAdminMutationUser(request, "admin-payment-settle", 20);
    const body = await readJson(request, z.union([manualSchema, lookupSchema]));
    if ("eventId" in body) {
      const { users } = getAdminServices();
      const member = body.userId
        ? await users.get({ userId: body.userId }).catch(() => null)
        : body.email ? (await users.list({ queries: [Query.equal("email", [body.email]), Query.limit(1)] })).users[0] : null;
      if (!member) throw new HttpError(404, "MEMBER_NOT_FOUND", body.userId ? "No NOIDA.FIT account has that ID" : "Give the buyer’s account email or ID");
      const ref = `payu:manual:${body.payment.replace(/[^A-Za-z0-9]/g, "").slice(0, 40)}`;
      // The amount must be a price this event sells (the chosen type's, or its single price), and one PayU
      // payment issues one ticket.
      const stored = await getEventRecord(body.eventId);
      if (!stored) throw new HttpError(404, "EVENT_NOT_FOUND", "Event was not found");
      const tiers = tiersOf(stored.record);
      const tier = body.tier ? tiers.find(item => item.id === body.tier) : undefined;
      if (body.tier && !tier) throw new HttpError(400, "TIER_UNAVAILABLE", "That ticket type isn’t on this event");
      const price = tier ? tier.price : tiers.length ? undefined : Math.round(parseEventPrice(stored.record.price).amount / 100);
      if (price === undefined) throw new HttpError(400, "TIER_REQUIRED", "Pick the ticket type they paid for");
      if (body.rupees > price) throw new HttpError(400, "AMOUNT_TOO_HIGH", `That ticket is ₹${price}; the amount can’t be more`);
      const reused = await listAppwriteDocuments<{ userId: string }>(appwriteCollections.rsvps, [Query.equal("eventId", body.eventId), Query.equal("paymentRef", ref), Query.limit(1)]).catch(() => []);
      if (reused.length && reused[0].userId !== member.$id) throw new HttpError(409, "PAYMENT_ALREADY_USED", "That PayU payment already issued someone else’s ticket");
      const ticket = await runAdminMutation(user, "payment.manual-ticket", `${body.eventId}:${member.$id}`, body.reason, () =>
        confirmTicketPayment(body.eventId, member.$id, body.rupees * 100, ref, body.tier ? `;t=${body.tier}` : undefined));
      const checkin = body.checkIn ? await runAdminMutation(user, "checkin.admin", `${body.eventId}:${member.$id}`, body.reason, () => adminCheckIn(body.eventId, member.$id, body.checkedInAt)) : null;
      // Sent (again) on every issue, so running it for a ticket already issued resends its email.
      const emailed = await sendTicketPaidEmail(member.$id, ticket);
      return jsonOk({ outcome: "paid", seatNumber: ticket.seatNumber, name: member.name, emailed, ...(checkin ? { checkedInAt: checkin.timestamp } : {}) });
    }
    const txnid = txnIdSchema.safeParse(body.payment).success ? body.payment : /^\d{5,20}$/.test(body.payment) ? await payuTxnIdFor(body.payment) : null;
    if (!txnid) throw new HttpError(404, "PAYMENT_NOT_FOUND", "PayU didn’t find that payment by its ID. Enter the buyer’s email and the ticket to issue it from the PayU dashboard instead.");
    const result = await runAdminMutation(user, "payment.settle", txnid, `Settle PayU payment ${body.payment} by hand`, () => settlePayuTransaction(txnid));
    return jsonOk({ txnid, ...result });
  } catch (error) {
    return jsonError(error, "The payment could not be settled");
  }
}
