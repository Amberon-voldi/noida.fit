import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createHmac } from "node:crypto";

let service: typeof import("../lib/services/participation");
const originalFetch = globalThis.fetch;
let rows = new Map<string, Record<string, unknown>>();
let calls: { path: string; method: string; body: Record<string, unknown> }[] = [];
let failParticipation = false;
let memberEnabled = true;
const key = "synthetic-checkin-secret-".repeat(3);
const participantId = "private-member";
const fitnessId = "NF-0123456789ABCDEF";
const operator = { id: "assigned-operator", labels: [] };
const signed = (payload: object) => { const data = Buffer.from(JSON.stringify(payload)).toString("base64url"); return `${data}.${createHmac("sha256", key).update(data).digest("base64url")}`; };

before(async () => {
  Object.assign(process.env, { NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "check-in-test", APPWRITE_KEY: "synthetic-runtime-key", APPWRITE_CHECKIN_SECRET: key, NEXT_PUBLIC_APPWRITE_DATABASE_ID: "check-in-test", ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(name => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${name}`, name.toLowerCase()])) });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)); assert.equal(url.origin, "https://appwrite.test");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path: url.pathname, method, body });
    if (url.pathname === `/v1/users/${participantId}`) return Response.json({ $id: participantId, status: memberEnabled, email: "not-for-operator@example.test", prefs: { private: true } });
    const match = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname); assert.ok(match, url.pathname);
    const [, collection, id] = match;
    const absent = () => Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
    if (method === "GET" && id) return rows.has(`${collection}/${id}`) ? Response.json(rows.get(`${collection}/${id}`)) : absent();
    if (method === "GET") {
      const queries = [...url.searchParams.values()].map(value => JSON.parse(value));
      const documents = [...rows.entries()].filter(([path, row]) => path.startsWith(`${collection}/`) && queries.filter(query => query.method === "equal").every(query => query.values.includes(row[query.attribute]))).map(([, row]) => row);
      return Response.json({ total: documents.length, documents });
    }
    if (method === "POST" || method === "PATCH") {
      if (collection === "participations" && failParticipation) return Response.json({ code: 503, message: "synthetic interruption" }, { status: 503 });
      const documentId = id ?? body.documentId;
      if (method === "POST" && rows.has(`${collection}/${documentId}`)) return Response.json({ code: 409, type: "document_already_exists", message: "conflict" }, { status: 409 });
      const row = { ...rows.get(`${collection}/${documentId}`), ...body.data, $id: documentId, $permissions: body.permissions ?? rows.get(`${collection}/${documentId}`)?.$permissions ?? [] };
      rows.set(`${collection}/${documentId}`, row); return Response.json(row, { status: method === "POST" ? 201 : 200 });
    }
    throw new Error(`Unexpected ${method} ${url.pathname}`);
  };
  service = await import("../lib/services/participation");
});
after(() => { globalThis.fetch = originalFetch; });
function reset() {
  rows = new Map(); calls = []; failParticipation = false; memberEnabled = true;
  rows.set("events/event", { $id: "event", title: "Synthetic session", status: "published", activityId: "running", organizerUserId: operator.id, startsAt: new Date(Date.now() + 10 * 60_000).toISOString(), endsAt: new Date(Date.now() + 70 * 60_000).toISOString() });
  rows.set(`fitness_ids/${participantId}`, { $id: participantId, userId: participantId, publicId: fitnessId, status: "active" });
  rows.set(`profiles/${participantId}`, { $id: participantId, userId: participantId, displayName: "Private participant", visibility: "private", bio: "private biography" });
  rows.set(`rsvps/${service.rsvpDocumentId("event", participantId)}`, { $id: service.rsvpDocumentId("event", participantId), eventId: "event", userId: participantId, status: "confirmed" });
}
async function pass() { return (await service.createParticipantCheckInToken(participantId)).token; }
const writes = () => calls.filter(call => ["POST", "PATCH"].includes(call.method));

test("participant QR is owner-issued, short-lived and contains no account/contact/private profile data", async t => {
  t.mock.method(console, "info", () => {}); reset();
  const result = await service.createParticipantCheckInToken(participantId);
  // 47 base32 characters: the QR packs them in alphanumeric mode, a 29×29 grid desk cameras read easily.
  assert.match(result.token, /^[A-Z2-7]{47}$/);
  const lifetime = Date.parse(result.expiresAt) - Date.now();
  assert.ok(lifetime > service.CHECKIN_TOKEN_TTL - 2000 && lifetime <= service.CHECKIN_TOKEN_TTL, "valid for 15 minutes");
  assert.deepEqual(service.verifyParticipantCheckInToken(result.token), { fitnessId, exp: Date.parse(result.expiresAt) }, "the .fit ID and expiry, nothing else");
  assert.equal(writes().length, 0);
  rows.get(`fitness_ids/${participantId}`)!.status = "revoked";
  await assert.rejects(service.createParticipantCheckInToken(participantId), /active .fit ID/);
});

test("the compact QR code refuses forged, altered, expired and over-long codes; a first-format QR still checks in", async t => {
  t.mock.method(console, "info", () => {}); reset();
  const token = await pass();
  const flip = (index: number) => token.slice(0, index) + (token[index] === "A" ? "B" : "A") + token.slice(index + 1);
  // Every character is signed: the .fit ID, the expiry and the signature itself.
  for (const index of [2, 16, 30, 46]) assert.throws(() => service.verifyParticipantCheckInToken(flip(index)), { code: "CHECKIN_TOKEN_INVALID" }, `character ${index}`);
  assert.throws(() => service.verifyParticipantCheckInToken(token.toLowerCase()), { code: "CHECKIN_TOKEN_INVALID" });
  // A code signed with another key, or claiming a longer life than the server issues.
  const forge = (signingKey: string, expSeconds: number) => {
    const body = Buffer.alloc(13); body[0] = 2; Buffer.from(fitnessId.slice(3), "hex").copy(body, 1); body.writeUInt32BE(expSeconds, 9);
    const bytes = Buffer.concat([body, createHmac("sha256", signingKey).update("participant-checkin:v2:").update(body).digest().subarray(0, 16)]);
    let bits = 0, value = 0, out = "";
    for (const byte of bytes) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[(value >>> (bits - 5)) & 31]; bits -= 5; } }
    return out + "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[(value << (5 - bits)) & 31];
  };
  const inFive = Math.floor(Date.now() / 1000) + 300;
  assert.equal(service.verifyParticipantCheckInToken(forge(key, inFive)).fitnessId, fitnessId, "the test's own encoder matches the server's");
  assert.throws(() => service.verifyParticipantCheckInToken(forge("another-key-".repeat(4), inFive)), { code: "CHECKIN_TOKEN_INVALID" });
  assert.throws(() => service.verifyParticipantCheckInToken(forge(key, inFive + 24 * 3600)), { code: "CHECKIN_TOKEN_INVALID" });
  assert.throws(() => service.verifyParticipantCheckInToken(forge(key, Math.floor(Date.now() / 1000) - 1)), { code: "CHECKIN_TOKEN_EXPIRED" });
  // A first-format QR opened before the switch still checks in.
  const firstFormat = signed({ v: 1, purpose: "participant-checkin", fitnessId, iat: Date.now() - 1000, exp: Date.now() + 60_000 });
  assert.equal((await service.checkInParticipant(operator, "event", firstFormat)).alreadyCheckedIn, false);
});

test("assigned operator scans a private participant QR; trusted attendance/passport are duplicate-safe and owner-only", async t => {
  t.mock.method(console, "info", () => {}); reset(); const token = await pass();
  const result = await service.checkInParticipant(operator, "event", token);
  assert.equal(result.displayName, "Private participant"); assert.equal(result.alreadyCheckedIn, false);
  assert.doesNotMatch(JSON.stringify(result), /private-member|userId|email|biography|permissions/);
  const checkin = rows.get(`checkins/${service.checkInDocumentId("event", participantId)}`)!;
  const participation = rows.get(`participations/${service.participationDocumentId("event", participantId)}`)!;
  assert.equal(checkin.userId, participantId); assert.equal(checkin.verificationMethod, "organizer_qr");
  assert.deepEqual(checkin.$permissions, [`read("user:${participantId}")`]);
  assert.equal(participation.status, "verified"); assert.equal(participation.occurredAt, checkin.timestamp);
  const repeated = await service.checkInParticipant(operator, "event", token);
  assert.equal(repeated.alreadyCheckedIn, true); assert.equal(repeated.checkedInAt, result.checkedInAt);
  assert.equal([...rows.keys()].filter(key => key.startsWith("checkins/")).length, 1);
});

test("participants, unrelated operators and label-only organizers cannot create or repair attendance", async t => {
  t.mock.method(console, "info", () => {}); reset(); const token = await pass(); calls = [];
  for (const actor of [{ id: participantId, labels: [] }, { id: "unrelated", labels: ["organizer"] }]) {
    await assert.rejects(service.checkInParticipant(actor, "event", token), /assigned operator/);
  }
  assert.equal(writes().length, 0);
  assert.ok(!calls.some(call => call.path.includes("fitness_ids")), "reject event access before resolving a private participant");
  await service.checkInParticipant({ id: "trusted-admin", labels: ["admin"] }, "event", token);
});

test("new attendance rejects expired/forged/legacy/profile QRs, wrong-event RSVP, bad windows and inactive accounts", async t => {
  t.mock.method(console, "info", () => {});
  for (const condition of ["expired", "forged", "legacy", "profile", "wrong-rsvp", "early", "closed", "cancelled", "inactive", "revoked"]) {
    reset(); let token = await pass();
    if (condition === "expired") token = signed({ v: 1, purpose: "participant-checkin", fitnessId, iat: Date.now() - 10000, exp: Date.now() - 1 });
    if (condition === "forged") token = token.slice(0, -2) + "xx";
    if (condition === "legacy") token = signed({ v: 1, purpose: "event-checkin", eventId: "event", iat: Date.now() - 10, exp: Date.now() + 10000 });
    if (condition === "profile") token = "https://noida.fit/@private-participant";
    if (condition === "wrong-rsvp") rows.delete(`rsvps/${service.rsvpDocumentId("event", participantId)}`);
    if (condition === "early") Object.assign(rows.get("events/event")!, { startsAt: new Date(Date.now() + 150 * 60_000).toISOString(), endsAt: new Date(Date.now() + 210 * 60_000).toISOString() });
    if (condition === "closed") Object.assign(rows.get("events/event")!, { startsAt: new Date(Date.now() - 180 * 60_000).toISOString(), endsAt: new Date(Date.now() - 90 * 60_000).toISOString() });
    if (condition === "cancelled") rows.get("events/event")!.status = "cancelled";
    if (condition === "inactive") memberEnabled = false;
    if (condition === "revoked") rows.get(`fitness_ids/${participantId}`)!.status = "revoked";
    calls = [];
    await assert.rejects(service.checkInParticipant(operator, "event", token), condition);
    assert.equal(writes().length, 0, condition);
  }
  assert.throws(() => service.checkInInputSchema.parse({ eventId: "event", token: "x".repeat(20), userId: "spoofed" }));
});

test("authorized retry repairs interrupted participation after cancellation without changing trusted attendance time", async t => {
  t.mock.method(console, "info", () => {}); reset(); const token = await pass(); failParticipation = true;
  await assert.rejects(service.checkInParticipant(operator, "event", token), /Attendance was recorded/);
  const timestamp = rows.get(`checkins/${service.checkInDocumentId("event", participantId)}`)!.timestamp;
  failParticipation = false; rows.get("events/event")!.status = "cancelled";
  const expired = signed({ v: 1, purpose: "participant-checkin", fitnessId, iat: Date.now() - 10000, exp: Date.now() - 1 });
  await assert.rejects(service.checkInParticipant({ id: "wrong", labels: [] }, "event", expired), /assigned operator/);
  const result = await service.checkInParticipant(operator, "event", expired);
  assert.equal(result.alreadyCheckedIn, true); assert.equal(result.checkedInAt, timestamp);
  assert.equal(rows.get(`participations/${service.participationDocumentId("event", participantId)}`)!.occurredAt, timestamp);
});

test("organizer workspace loads many events with a fixed number of batched queries", async () => {
  reset();
  const organizer = await import("../lib/services/organizer");
  const events = Array.from({ length: 40 }, (_, index) => ({
    id: `event-${index}`, slug: `event-${index}`, title: `Session ${index}`, status: "published" as const, organizerUserId: operator.id,
    startsAt: new Date(Date.now() + 10 * 60_000).toISOString(), endsAt: new Date(Date.now() + 70 * 60_000).toISOString(), capacity: 20,
  })) as unknown as import("../types/event").Event[];
  rows.set(`rsvps/${service.rsvpDocumentId("event-3", participantId)}`, { $id: service.rsvpDocumentId("event-3", participantId), eventId: "event-3", userId: participantId, status: "confirmed", seatNumber: 2 });
  rows.set(`checkins/${service.checkInDocumentId("event-3", participantId)}`, { $id: service.checkInDocumentId("event-3", participantId), eventId: "event-3", userId: participantId, timestamp: "2026-11-01T01:00:00.000Z" });
  calls = [];
  const summaries = await organizer.getOrganizerEventSummaries(operator, events);
  // Cloudflare Workers cap subrequests per invocation; per-event reads exceeded it in production.
  assert.ok(calls.length <= 3, `expected ≤3 Appwrite calls, saw ${calls.length}`);
  assert.equal(summaries.length, 40);
  const busy = summaries.find(summary => summary.event.id === "event-3")!;
  assert.equal(busy.confirmedRsvps, 1);
  assert.equal(busy.checkedIn, 1);
  assert.equal(busy.capacityRemaining, 19);
  assert.equal(busy.checkInWindow, "open");
  assert.deepEqual(busy.attendees, [{ displayName: "Private participant", rsvpStatus: "confirmed", seatNumber: 2, checkInStatus: "checked_in", checkedInAt: "2026-11-01T01:00:00.000Z" }]);
  assert.ok(!JSON.stringify(summaries).includes(participantId), "account IDs never reach the organizer DTO");
  await assert.rejects(organizer.getOrganizerEventSummaries({ id: "someone-else", labels: [] }, events), { code: "ORGANIZER_REQUIRED" });
});
