/**
 * Who is owed a booking notice for one session (lib/services/booking-notices.ts sends them): every member
 * holding a confirmed ticket gets its confirmation once, and a member who booked friends gets each friend's
 * guest pass link once that friend's seat is confirmed, to send on WhatsApp (friends give only a mobile number,
 * so the member who booked them passes the link on). Pure, so it's testable without Appwrite.
 */

export type TicketVariant = "paid" | "spot" | "free";
/** The dedupe kind: a ticket paid online gets its own notice even after its "pay on WhatsApp" spot email. */
export type TicketNoticeKind = "paid" | "confirmed";

export interface PlanTicketRow {
  $id: string; userId: string; status: string; seatNumber: number;
  amount?: number; paymentStatus?: string; paymentRef?: string;
}
export interface PlanGuestRow { $id: string; linkId: string; name: string; phone: string }

export interface FriendPassNotice { passId: string; name: string; phone: string; seatNumber?: number }
export interface BookingNoticePlan {
  bookerId: string; rsvpId: string; seatNumber: number;
  variant: TicketVariant; kind: TicketNoticeKind;
  paymentRef?: string; amount?: number;
  friends: FriendPassNotice[];
}

export function ticketVariant(row: Pick<PlanTicketRow, "amount" | "paymentStatus">): TicketVariant {
  // Paid with nothing to pay: a discount code took the whole price off, so it reads as a free booking.
  if (row.paymentStatus === "paid") return row.amount ? "paid" : "free";
  return row.amount && row.amount > 0 ? "spot" : "free";
}

export function planBookingNotices(
  rows: PlanTicketRow[],
  guests: PlanGuestRow[],
  helpers: { isGuestHolder: (userId: string) => boolean; holderOf: (phone: string) => string; buddyLinkOf: (userId: string) => string },
): BookingNoticePlan[] {
  const confirmedBy = new Map(rows.filter(row => row.status === "confirmed").map(row => [row.userId, row]));
  const plans: BookingNoticePlan[] = [];
  for (const row of confirmedBy.values()) {
    if (helpers.isGuestHolder(row.userId)) continue;
    const link = helpers.buddyLinkOf(row.userId);
    const friends = guests.filter(guest => guest.linkId === link).flatMap(guest => {
      const seat = confirmedBy.get(helpers.holderOf(guest.phone));
      return seat ? [{ passId: guest.$id, name: guest.name, phone: guest.phone, ...(Number.isSafeInteger(seat.seatNumber) ? { seatNumber: seat.seatNumber } : {}) }] : [];
    }).sort((a, b) => (a.seatNumber ?? 1e9) - (b.seatNumber ?? 1e9));
    const variant = ticketVariant(row);
    plans.push({
      bookerId: row.userId, rsvpId: row.$id, seatNumber: row.seatNumber, variant, kind: variant === "paid" ? "paid" : "confirmed",
      ...(row.paymentRef ? { paymentRef: row.paymentRef } : {}), ...(row.amount ? { amount: row.amount } : {}), friends,
    });
  }
  return plans;
}

/** The WhatsApp message a member sends a friend: a chat to the friend's number with their pass link typed in. */
export function friendWhatsAppLink(friend: { name: string; phone: string }, event: { title: string; day: string; startTime: string; venueName: string }, passUrl: string): string {
  const first = friend.name.trim().split(/\s+/)[0] || "there";
  const when = [event.day, event.startTime].filter(Boolean).join(", ");
  const text = `Hi ${first}! I’ve booked you a spot at ${event.title}${when ? ` (${when})` : ""} at ${event.venueName}. Here’s your guest pass, show its QR at check-in: ${passUrl}`;
  return `https://wa.me/91${friend.phone}?text=${encodeURIComponent(text)}`;
}
