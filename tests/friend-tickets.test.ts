import assert from "node:assert/strict";
import { after, before, test } from "node:test";

// Isolated SDK transport: no credentials, accounts or live Appwrite mutations.
let service: typeof import("../lib/services/participation");
const originalFetch = globalThis.fetch;
let rows = new Map<string, Record<string, unknown>>();
let writes: { method: string; collection: string; data?: Record<string, unknown> }[] = [];
let ticketSchema = true;
/** Emails sent through Appwrite Messaging; `emailDown` makes the provider fail. */
let emails: Record<string, unknown>[] = [];
let emailDown = false;
const member = "ticket-member";
const fitnessId = "NF-0123456789ABCDEF";
const operator = { id: "assigned-operator", labels: [] };

before(async () => {
  Object.assign(process.env, { NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "tickets-test", APPWRITE_KEY: "synthetic-runtime-key", APPWRITE_CHECKIN_SECRET: "synthetic-checkin-secret-".repeat(3), NEXT_PUBLIC_APPWRITE_DATABASE_ID: "tickets-test", ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(name => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${name}`, name.toLowerCase()])) });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); assert.equal(url.origin, "https://appwrite.test");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname === `/v1/users/${member}`) return Response.json({ $id: member, status: true });
    if (url.pathname === "/v1/messaging/messages/email") {
      if (emailDown) return Response.json({ code: 401, type: "general_unauthorized_scope", message: "missing scope" }, { status: 401 });
      emails.push(body);
      return Response.json({ $id: body.messageId, status: "processing" }, { status: 201 });
    }
    const match = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname); assert.ok(match, url.pathname);
    const [, collection, id] = match;
    const key = `${collection}/${id ?? body.documentId}`;
    if (method === "GET" && id) return rows.has(key) ? Response.json(rows.get(key)) : Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
    if (method === "GET") {
      const queries = [...url.searchParams.values()].map(value => JSON.parse(value));
      const documents = [...rows.entries()].filter(([path, row]) => path.startsWith(`${collection}/`) && queries.filter(query => query.method === "equal").every(query => query.values.includes(row[query.attribute]))).map(([, row]) => row);
      return Response.json({ total: documents.length, documents });
    }
    writes.push({ method, collection, data: body.data });
    if (method === "DELETE") { rows.delete(key); return new Response(null, { status: 204 }); }
    // A project where `npm run appwrite:setup` has not yet added the ticket attributes.
    if (!ticketSchema && body.data && "amount" in body.data) return Response.json({ code: 400, type: "document_invalid_structure", message: "Unknown attribute: amount" }, { status: 400 });
    if (method === "POST" && rows.has(key)) return Response.json({ code: 409, type: "document_already_exists", message: "conflict" }, { status: 409 });
    const row = { ...rows.get(key), ...body.data, $id: id ?? body.documentId };
    rows.set(key, row);
    return Response.json(row, { status: method === "POST" ? 201 : 200 });
  };
  service = await import("../lib/services/participation");
});
after(() => { globalThis.fetch = originalFetch; });

function reset() {
  rows = new Map(); writes = []; ticketSchema = true; emails = []; emailDown = false;
  const schedule = { status: "published", activityId: "running", capacity: 4, organizerUserId: operator.id, startsAt: new Date(Date.now() + 10 * 60_000).toISOString(), endsAt: new Date(Date.now() + 70 * 60_000).toISOString() };
  rows.set("events/paid", { $id: "paid", title: "Synthetic paid session", ...schedule, payload: JSON.stringify({ price: "₹199" }) });
  rows.set("events/free", { $id: "free", title: "Synthetic free session", ...schedule, payload: JSON.stringify({ price: "FREE" }) });
  rows.set(`fitness_ids/${member}`, { $id: member, userId: member, publicId: fitnessId, status: "active" });
  rows.set(`profiles/${member}`, { $id: member, userId: member, displayName: "Ticket holder" });
}
const ticketRow = (eventId: string, userId = member) => rows.get(`rsvps/${service.rsvpDocumentId(eventId, userId)}`);


test("friends paid for with the member's ticket are held with the payment and confirmed with it", async t => {
  t.mock.method(console, "info", () => {}); reset();
  const txn = "NFaaaaaaaaaaaaaaaaaaaa";
  const own = await service.holdTicket(member, "paid", 19900);
  const friendA = await service.holdFriendSeat("guest.friend-a", "paid", member, txn);
  const friendB = await service.holdFriendSeat("guest.friend-b", "paid", member, txn);
  assert.deepEqual([own.seatNumber, friendA.seatNumber, friendB.seatNumber], [1, 2, 3]);
  assert.equal(friendA.status, "pending");
  assert.equal(friendA.amount, 19900, "a friend pays the full price");
  const ref = `payu:${txn}:mih1`;
  const seats = await service.friendSeatsForPayment("paid", member, txn, ref);
  assert.equal(seats.length, 2);
  const friendsTotal = seats.reduce((sum, seat) => sum + (seat.amount ?? 0), 0);
  // PayU charged all three tickets; the member's ticket takes its own share.
  const ticket = await service.confirmTicketPayment("paid", member, 3 * 19900 - friendsTotal, ref);
  assert.equal(ticket.paymentStatus, "paid");
  const confirmed = await service.confirmFriendSeats("paid", member, txn, ref);
  assert.deepEqual(confirmed.map(seat => seat.status), ["confirmed", "confirmed"]);
  assert.equal(ticketRow("paid", "guest.friend-a")!.paymentStatus, "paid");
  assert.match(String(ticketRow("paid", "guest.friend-a")!.paymentRef), /^payu:NFa+:mih1;b=ticket-member/);
  // Settling again (the webhook after the return page) changes nothing and still sees both friends as paid.
  const again = await service.friendSeatsForPayment("paid", member, txn, ref);
  assert.deepEqual(again.map(seat => seat.paid), [true, true]);
  assert.equal((await service.confirmTicketPayment("paid", member, 3 * 19900 - again.reduce((sum, seat) => sum + (seat.amount ?? 0), 0), ref)).paymentStatus, "paid");
  // A friend who already has a ticket can't be bought another.
  await assert.rejects(service.holdFriendSeat("guest.friend-a", "paid", member, "NFbbbbbbbbbbbbbbbbbbbb"), { code: "FRIEND_ALREADY_GOING" });
});

test("a new checkout gives back friends' holds that aren't in it", async t => {
  t.mock.method(console, "info", () => {}); reset();
  await service.holdTicket(member, "paid", 19900);
  await service.holdFriendSeat("guest.friend-a", "paid", member, "NFaaaaaaaaaaaaaaaaaaaa");
  await service.holdFriendSeat("guest.friend-b", "paid", member, "NFaaaaaaaaaaaaaaaaaaaa");
  await service.releaseFriendHolds("paid", member, ["guest.friend-b"]);
  assert.equal(ticketRow("paid", "guest.friend-a"), undefined);
  assert.ok(ticketRow("paid", "guest.friend-b"));
  // The member pays for themselves alone: no friend seat is on that payment.
  assert.deepEqual(await service.friendSeatsForPayment("paid", member, "NFcccccccccccccccccccc", "payu:NFcccccccccccccccccccc:m"), []);
});

test("a friend at a free session gets a confirmed seat tagged with the member; paid sessions take friends at checkout", async t => {
  t.mock.method(console, "info", () => {}); reset();
  await service.createRsvp(member, "free");
  const { rsvp, fresh } = await service.claimFriendSeat("guest.friend-a", "free", member);
  assert.equal(fresh, true);
  assert.equal(rsvp.status, "confirmed");
  assert.equal(ticketRow("free", "guest.friend-a")!.paymentRef, "buddy:ticket-member");
  assert.deepEqual((await service.friendSeatsOf("free", member)).map(seat => seat.userId), ["guest.friend-a"]);
  assert.equal((await service.claimFriendSeat("guest.friend-a", "free", member)).fresh, false);
  await assert.rejects(service.claimFriendSeat("guest.friend-b", "paid", member), { code: "PAYMENT_REQUIRED" });
});
