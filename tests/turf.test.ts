import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";
import { turfDates, turfSlots, type TurfHire } from "../lib/turf";

const originalFetch = globalThis.fetch;
const rows = new Map<string, Record<string, unknown>>();
let turf: typeof import("../lib/services/turf"), tickets: typeof import("../lib/services/participation"), data: typeof import("../lib/data");
let place: import("../types/place").Place;
let sequence = 0;
const hire: TurfHire = { open: true, dayPrice: 1200, nightPrice: 1800, nightFrom: "20:00", nightTo: "06:00", turfs: 1, blocked: [] };
const date = turfDates(Date.now())[3];
const code = (value: string) => ({ code: value });
const slotOf = async (start: string) => (await turf.getTurfDays(place))!.find(day => day.date === date)!.slots.find(slot => slot.start === start)!;
async function setHire(change: Partial<TurfHire>) {
  const record = { ...place, turf: { ...hire, ...change } };
  rows.set("places/ground", { $id: "ground", slug: "ground", status: "published", payload: JSON.stringify(record) });
  (await import("../lib/appwrite/database")).invalidateSharedReads("places");
  place = (await data.getPlaceBySlug("ground"))!;
}

before(async () => {
  const require = createRequire(import.meta.url), serverPath = require.resolve("next/server");
  require.cache[serverPath] = { id: serverPath, filename: serverPath, loaded: true, exports: { ...require("next/server"), connection: async () => undefined } } as NodeJS.Module;
  Object.assign(process.env, {
    NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "turf-test", APPWRITE_KEY: "synthetic-key", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "turf-test", APPWRITE_CHECKIN_SECRET: "synthetic-checkin-secret-".repeat(3),
    ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(key => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${key}`, key.toLowerCase()])),
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); assert.equal(url.origin, "https://appwrite.test");
    if (url.pathname.startsWith("/v1/users/")) return Response.json({ $id: url.pathname.split("/").pop(), status: true });
    const match = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname); assert.ok(match, url.pathname);
    const [, collection, id] = match, method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    const key = `${collection}/${id ?? body.documentId}`;
    if (method === "GET" && id) return rows.has(key) ? Response.json(rows.get(key)) : Response.json({ code: 404, message: "absent" }, { status: 404 });
    if (method === "GET") {
      const queries = [...url.searchParams.values()].map(value => JSON.parse(value)).filter(query => query.method === "equal");
      for (const query of queries) assert.ok(query.values.length <= 100);
      const documents = [...rows].filter(([path, row]) => path.startsWith(`${collection}/`) && queries.every(query => query.values.includes(row[query.attribute]))).map(([, row]) => row);
      return Response.json({ total: documents.length, documents });
    }
    if (method === "DELETE") { rows.delete(key); return new Response(null, { status: 204 }); }
    if (method === "POST" && rows.has(key)) return Response.json({ code: 409, message: "conflict" }, { status: 409 });
    const row = { ...rows.get(key), ...body.data, $id: id ?? body.documentId, $updatedAt: `v${++sequence}` };
    rows.set(key, row);
    return Response.json(row, { status: method === "POST" ? 201 : 200 });
  };
  data = await import("../lib/data"); turf = await import("../lib/services/turf"); tickets = await import("../lib/services/participation");
});
after(() => { globalThis.fetch = originalFetch; });
beforeEach(async () => {
  rows.clear();
  const { invalidateSharedReads } = await import("../lib/appwrite/database");
  for (const name of ["events", "rsvps", "communities", "memberships", "activities"]) invalidateSharedReads(name);
  rows.set("activities/fb", { $id: "fb", slug: "football", status: "published", payload: JSON.stringify({ slug: "football", name: "Football" }) });
  place = { id: "ground", slug: "ground", name: "Ground", sector: "Sector 1", activities: ["football"], status: "published", demo: false } as unknown as typeof place;
  await setHire({});
});

test("a day has sixteen slots: night prices from 8 PM to 6 AM, by when a slot starts", () => {
  const slots = turfSlots(hire, "2027-01-04");
  assert.equal(slots.length, 16);
  assert.deepEqual(slots.filter(slot => slot.price === 1800).map(slot => slot.start), ["00:00", "01:30", "03:00", "04:30", "21:00", "22:30"]);
  assert.deepEqual([slots[15].startTime, slots[15].endTime, slots[15].endsAt], ["10:30 PM", "12:00 AM", "2027-01-04T18:30:00.000Z"]);
});

test("times can be blocked on one date or every week, up to midnight", () => {
  const blocked = (block: TurfHire["blocked"][number], day: string) => turfSlots({ ...hire, blocked: [block] }, day).filter(slot => slot.blocked).map(slot => slot.start);
  assert.deepEqual(blocked({ days: [1], from: "17:00", to: "18:00" }, "2027-01-04"), ["16:30"]);
  assert.deepEqual(blocked({ days: [1], from: "17:00", to: "18:00" }, "2027-01-05"), []);
  assert.deepEqual(blocked({ date: "2027-01-05", days: [], from: "21:00", to: "00:00" }, "2027-01-05"), ["21:00", "22:30"]);
});

test("a slot opens once, stays out of the listings, and is sold to one person at its price", async () => {
  const [first, second] = await Promise.all([turf.openTurfSlot("ground", date, "21:00"), turf.openTurfSlot("ground", date, "21:00")]);
  assert.deepEqual(first, second);
  const events = [...rows].filter(([key]) => key.startsWith("events/")).map(([, row]) => row);
  assert.equal(events.length, 1);
  const event = (await data.getEventBySlug(first.slug))!;
  assert.deepEqual([event.price, event.capacity, event.communitySlug], ["₹1800", 1, "ground"]);
  assert.equal((await data.getDirectory()).events.length, 0);
  assert.equal((await slotOf("21:00")).state, "open");
  await assert.rejects(tickets.holdTicket("anna", event.id, 1_200_00), code("PRICE_CHANGED"));
  await tickets.holdTicket("anna", event.id, 1_800_00);
  assert.equal((await slotOf("21:00")).state, "booked", "someone paying right now holds the slot");
  await assert.rejects(tickets.holdTicket("ben", event.id, 1_800_00), code("EVENT_FULL"));
  await tickets.confirmTicketPayment(event.id, "anna", 1_800_00, "payu:1");
  assert.equal((await slotOf("21:00")).state, "booked");
});

test("a slot blocked, repriced or closed after it was opened can't be bought from its old page", async () => {
  const { slug } = await turf.openTurfSlot("ground", date, "09:00");
  const id = (await data.getEventBySlug(slug))!.id;
  await setHire({ blocked: [{ date, days: [], from: "09:00", to: "10:30" }] });
  assert.equal((await slotOf("09:00")).state, "closed");
  await assert.rejects(tickets.holdTicket("anna", id, 1_200_00), code("SLOT_CLOSED"));
  await assert.rejects(turf.openTurfSlot("ground", date, "09:00"), code("SLOT_CLOSED"));
  await setHire({ dayPrice: 1300 });
  await assert.rejects(tickets.holdTicket("anna", id, 1_200_00), code("PRICE_CHANGED"));
  await turf.openTurfSlot("ground", date, "09:00");
  assert.equal((await tickets.holdTicket("anna", id, 1_300_00)).status, "pending");
  await setHire({ open: false });
  assert.equal(await turf.getTurfDays(place), null);
  await assert.rejects(turf.openTurfSlot("ground", date, "10:30"), code("TURF_NOT_OPEN"));
});

test("only slots on offer open: no odd times, past or far dates; a listed session takes the turf", async () => {
  for (const [day, start] of [[date, "09:15"], ["2020-01-01", "09:00"], ["2099-01-01", "09:00"]]) await assert.rejects(turf.openTurfSlot("ground", day, start), code("SLOT_CLOSED"));
  const batch = { slug: "batch", title: "Batch", venueSlug: "ground", startsAt: `${date}T17:00:00+05:30`, endsAt: `${date}T18:00:00+05:30`, date };
  rows.set("events/batch", { $id: "batch", ...batch, status: "published", payload: JSON.stringify(batch) });
  (await import("../lib/appwrite/database")).invalidateSharedReads("events");
  assert.equal((await slotOf("16:30")).state, "closed");
  await assert.rejects(turf.openTurfSlot("ground", date, "16:30"), code("SLOT_CLOSED"));
  assert.equal((await slotOf("18:00")).state, "open");
});

test("a booked slot checks in with a .fit QR; anyone else is refused, and pointed to their own slot", async () => {
  const staff = { id: "academy", labels: ["admin"] };
  const make = async (start: string, minutesAway: number) => {
    const { id } = await turf.openTurfSlot("ground", date, start);
    const startsAt = new Date(Date.now() + minutesAway * 60_000).toISOString(), endsAt = new Date(Date.now() + (minutesAway + 90) * 60_000).toISOString();
    Object.assign(rows.get(`events/${id}`)!, { startsAt, endsAt });
    return id;
  };
  const slot = await make("09:00", 30), next = await make("10:30", 80);
  const member = (userId: string, serial: string) => { rows.set(`fitness_ids/${userId}`, { $id: userId, userId, publicId: `NF-0123456789ABCDE${serial}`, status: "active" }); rows.set(`profiles/${userId}`, { $id: userId, userId, displayName: userId }); };
  member("anna", "1"); member("ben", "2"); member("cara", "3");
  const scan = async (eventId: string, userId: string, desk = {}) => tickets.checkInParticipant(staff, eventId, (await tickets.createParticipantCheckInToken(userId)).token, desk);
  assert.deepEqual((await data.getOrganizerEvents("academy", true)).map(event => event.id), [], "slots nobody booked stay out of the desk's list");
  for (const [userId, id] of [["anna", slot], ["ben", next]] as const) { await tickets.holdTicket(userId, id, 1_200_00); await tickets.confirmTicketPayment(id, userId, 1_200_00, `payu:${userId}`); }
  assert.deepEqual((await data.getOrganizerEvents("academy", true)).map(event => event.id).sort(), [slot, next].sort());

  const refused = (message: RegExp) => (error: { code: string; message: string; details?: unknown }) => { assert.equal(error.code, "SLOT_NOT_BOOKED"); assert.match(error.message, message); assert.equal(error.details, undefined, "the desk offers no gift or walk-in"); return true; };
  await assert.rejects(scan(slot, "ben"), refused(/ben is booked for .*10:30/));
  await assert.rejects(scan(slot, "cara", { register: true, gift: true }), refused(/cara hasn’t booked this slot/));
  assert.equal((await scan(slot, "anna")).alreadyCheckedIn, false);
  assert.equal((await scan(slot, "anna")).alreadyCheckedIn, true);
  assert.ok(await tickets.getCheckInTime(slot, "anna"));
  const { event, window } = await tickets.getOperatedEventForBatch(staff, slot);
  assert.deepEqual(await tickets.offlineCheckIn(staff, event, window, "cara", Date.now(), { register: true, gift: true }, "offline"), { status: "rejected", code: "SLOT_NOT_BOOKED" });
});
