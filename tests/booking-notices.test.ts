import assert from "node:assert/strict";
import { test } from "node:test";
import { friendWhatsAppLink, planBookingNotices, ticketVariant, type PlanGuestRow, type PlanTicketRow } from "../lib/booking-notice-plan";
import { friendPassesEmail, spotConfirmedEmail, type SpotConfirmedInput } from "../lib/email/spot-confirmed";

const helpers = {
  isGuestHolder: (userId: string) => userId.startsWith("guest."),
  holderOf: (phone: string) => `guest.${phone}`,
  buddyLinkOf: (userId: string) => `buddy:${userId}`,
};
const ticket = (id: string, userId: string, extra: Partial<PlanTicketRow> = {}): PlanTicketRow => ({ $id: id, userId, status: "confirmed", seatNumber: 1, ...extra });

test("each confirmed member gets one notice, guests' own seats get none, and the kind follows payment", () => {
  const rows = [
    ticket("r1", "asha", { amount: 9900, paymentStatus: "paid", seatNumber: 2 }),
    ticket("r2", "ravi", { amount: 9900, paymentStatus: "pending" }),
    ticket("r3", "meera"),
    ticket("r4", "guest.9876543210"),
    { ...ticket("r5", "kabir"), status: "pending" },
  ];
  const plans = planBookingNotices(rows, [], helpers);
  assert.deepEqual(plans.map(plan => [plan.bookerId, plan.variant, plan.kind]), [["asha", "paid", "paid"], ["ravi", "spot", "confirmed"], ["meera", "free", "confirmed"]]);
  assert.equal(ticketVariant({ paymentStatus: "gift" }), "free");
});

test("a member's friends are listed only once their own seat is confirmed, in seat order", () => {
  const rows = [
    ticket("r1", "asha"),
    ticket("s1", "guest.9000000002", { seatNumber: 5 }),
    ticket("s2", "guest.9000000001", { seatNumber: 4 }),
    { ...ticket("s3", "guest.9000000003"), status: "pending" },
  ];
  const guests: PlanGuestRow[] = [
    { $id: "pA", linkId: "buddy:asha", name: "Neha", phone: "9000000002" },
    { $id: "pB", linkId: "buddy:asha", name: "Arjun", phone: "9000000001" },
    { $id: "pC", linkId: "buddy:asha", name: "Pending Pal", phone: "9000000003" },
    { $id: "pD", linkId: "gift-link-1", name: "Gift Guest", phone: "9000000004" },
  ];
  const [plan] = planBookingNotices(rows, guests, helpers);
  assert.deepEqual(plan.friends.map(friend => [friend.passId, friend.seatNumber]), [["pB", 4], ["pA", 5]]);
});

test("the WhatsApp link opens a chat to the friend's Indian number with their pass link typed in", () => {
  const link = friendWhatsAppLink({ name: "Neha Gupta", phone: "9000000002" }, { title: "Run & Rave", day: "Sun, 22 Nov", startTime: "06:30 AM", venueName: "Cafe" }, "https://noida.fit/pass/pA");
  const url = new URL(link);
  assert.equal(url.origin + url.pathname, "https://wa.me/919000000002");
  const text = url.searchParams.get("text") ?? "";
  assert.match(text, /^Hi Neha!/);
  assert.ok(text.includes("Run & Rave") && text.endsWith("https://noida.fit/pass/pA"));
});

const event: SpotConfirmedInput["event"] = {
  slug: "sunday-run", title: "Sunday <Run>", date: "2026-12-20", startTime: "06:30 AM", endTime: "08:00 AM",
  venueName: "Sector 18 Park", sector: "Sector 18", communityName: "Aawaara Miles",
};
const friends = [{ name: "<b>Neha</b>", seatNumber: 4, passUrl: "https://noida.fit/pass/pA", whatsappUrl: "https://wa.me/919000000002?text=Hi%20Neha" }];

test("a free ticket's confirmation has nothing to pay and no WhatsApp payment step", () => {
  const email = spotConfirmedEmail({ event, seatNumber: 3, name: "Asha Rao", phone: "", amount: 0, free: true });
  assert.ok(email.html.includes("Nothing to pay"));
  assert.ok(!/payment link|Pay through the link|To pay/.test(email.html + email.preheader));
});

test("friends' passes ride along on the confirmation, escaped, each with its WhatsApp button", () => {
  const { html } = spotConfirmedEmail({ event, seatNumber: 3, name: "Asha", phone: "", amount: 9900, paid: true, friends });
  assert.ok(html.includes("Your friends’ passes") && html.includes("Send on WhatsApp"));
  assert.ok(html.includes("https://wa.me/919000000002?text=Hi%20Neha") && html.includes("https://noida.fit/pass/pA"));
  assert.ok(!html.includes("<b>Neha</b>") && html.includes("&lt;b&gt;Neha&lt;/b&gt;"));
  assert.ok(!spotConfirmedEmail({ event, seatNumber: 3, name: "Asha", phone: "", amount: 9900, paid: true }).html.includes("Your friends’ passes"));
});

test("passes ready after the confirmation get their own short email", () => {
  const email = friendPassesEmail({ event, name: "Asha Rao", friends });
  assert.match(email.subject, /Send your friends their passes for Sunday <Run>/);
  assert.ok(email.html.includes("Your friends are in, Asha!") && email.html.includes("Send on WhatsApp"));
  assert.ok(!email.html.includes("Sunday <Run>") && !/undefined|Invalid Date/.test(email.html));
});
