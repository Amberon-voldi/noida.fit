import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign, verify, createPublicKey, type KeyObject } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { installAppwrite, member, resetDb, rejectsWith, rowsOf, rsvp, seed, seedEvent, viewer } from "./community-harness";

let offline: typeof import("../lib/community/offline");
let restore: () => void;
const organizer = viewer("organizer");

before(async () => {
  restore = installAppwrite();
  process.env.OFFLINE_PASS_SIGNING_KEYS = JSON.stringify([{ kid: "k1", privateKey: randomBytes(32).toString("base64url") }]);
  offline = await import("../lib/community/offline");
});
after(() => { restore(); delete process.env.OFFLINE_PASS_SIGNING_KEYS; });

let device: { privateKey: KeyObject; raw: string };
const NOW = Date.now();
const START = NOW - 10 * 60_000;

beforeEach(async () => {
  await resetDb();
  member("asha");
  member("organizer");
  seed("fitness_ids", { $id: "asha", userId: "asha", publicId: "NF-00000000000000AA", status: "active" });
  seedEvent("ev1", START, START + 3_600_000);
  await rsvp("ev1", "asha", 1);
  const pair = generateKeyPairSync("ed25519");
  device = { privateKey: pair.privateKey, raw: pair.publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64url") };
});

/** The app's proof of possession: ts (uint32 BE) ‖ Ed25519(device, "NF-PROOF" ‖ ts ‖ jti). */
function withProof(qr: string, atMs: number, key = device.privateKey) {
  const payload = JSON.parse(Buffer.from(qr.slice("NF-PASS:".length).split(".")[1], "base64url").toString());
  const ts = Buffer.alloc(4); ts.writeUInt32BE(Math.floor(atMs / 1000));
  const signature = sign(null, Buffer.concat([Buffer.from("NF-PROOF"), ts, Buffer.from(payload.jti)]), key);
  return `${qr}.${Buffer.concat([ts, signature]).toString("base64url")}`;
}

/** Flips one character in the middle of the signature. */
function tamper(qr: string) {
  const parts = qr.split(".");
  const sig = parts[2];
  const middle = Math.floor(sig.length / 2);
  parts[2] = sig.slice(0, middle) + (sig[middle] === "A" ? "B" : "A") + sig.slice(middle + 1);
  return parts.join(".");
}

async function pass() {
  return (await offline.issueOfflinePass(viewer("asha"), { devicePublicKey: device.raw, deviceName: "Pixel" })).pass;
}

test("an offline pass is Ed25519-signed, carries no contact details and verifies with the published key", async () => {
  const issued = await pass();
  assert.ok(issued.qr.startsWith("NF-PASS:1."));
  const [, payloadPart, sigPart] = issued.token.split(".");
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString());
  assert.deepEqual(Object.keys(payload).sort(), ["dk", "exp", "f", "iat", "jti", "kid", "n", "nbf", "u", "v"]);
  assert.equal(payload.f, "NF-00000000000000AA");
  assert.equal(payload.exp - payload.nbf, 14 * 86_400);
  assert.equal(Buffer.from(payload.jti, "base64url").length, 16);
  const keys = await offline.checkinKeys(organizer, null);
  const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(keys.keys[0].publicKey, "base64url")]), format: "der", type: "spki" });
  assert.ok(verify(null, Buffer.from(`1.${payloadPart}`), publicKey, Buffer.from(sigPart, "base64url")));
  assert.equal(keys.maxOfflineHours, 72);
  assert.ok(issued.qr.length < 400, `QR length ${issued.qr.length}`);
  await rejectsWith(offline.checkinKeys(viewer("asha"), null), "FORBIDDEN");
  await rejectsWith(offline.issueOfflinePass(viewer("asha"), { devicePublicKey: "nope" }), "VALIDATION");
});

test("offline passes are FEATURE_OFF without signing keys, and limited to 10 a day", async () => {
  const keys = process.env.OFFLINE_PASS_SIGNING_KEYS;
  delete process.env.OFFLINE_PASS_SIGNING_KEYS;
  try { await rejectsWith(pass(), "FEATURE_OFF"); } finally { process.env.OFFLINE_PASS_SIGNING_KEYS = keys; }
  for (let i = 0; i < 10; i++) await pass();
  await rejectsWith(pass(), "RATE_LIMITED");
});

test("revoking: one pass or all; the scanner downloads the revocations as a delta", async () => {
  const first = await pass();
  const second = await pass();
  const jti = (qr: string) => JSON.parse(Buffer.from(qr.split(".")[1], "base64url").toString()).jti;
  const before = await offline.checkinKeys(organizer, null);
  assert.deepEqual(before.revoked.jtis, []);
  assert.deepEqual(await offline.revokeOfflinePasses(viewer("asha"), { jti: jti(first.token) }), { revoked: 1 });
  assert.deepEqual(await offline.revokeOfflinePasses(viewer("ravi"), { jti: jti(second.token) }), { revoked: 0 }, "not someone else's");
  const delta = await offline.checkinKeys(organizer, before.cursor);
  assert.deepEqual(delta.revoked.jtis, [jti(first.token)]);
  assert.deepEqual(await offline.revokeOfflinePasses(viewer("asha"), {}), { revoked: 1 });
  const all = await offline.checkinKeys(organizer, null);
  assert.equal(all.revoked.members[0].u, "asha");
});

test("the roster names the guest list for the scanner with no contact details, and versions it", async () => {
  await rsvp("ev1", "ravi", 2, { amount: 29900, paymentStatus: "pending", paymentRef: "whatsapp:9876543210:Ravi" });
  member("ravi");
  const roster = await offline.eventRoster(organizer, "ev1");
  assert.deepEqual(roster.attendees.map(item => [item.u, item.displayName, item.seatNumber, item.amountDue]), [["asha", "Asha", 1, 0], ["ravi", "Ravi", 2, 29900]]);
  assert.ok(!JSON.stringify(roster).includes("9876543210"), "no phone numbers");
  assert.equal(roster.version, (await offline.eventRoster(organizer, "ev1")).version);
  assert.equal(roster.priceForWalkIn, null);
  await rejectsWith(offline.eventRoster(viewer("asha"), "ev1"), "FORBIDDEN");
  await rejectsWith(offline.eventRoster(organizer, "missing"), "NOT_FOUND");
});

const scan = (code: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ clientId: `c-${randomBytes(4).toString("hex")}`, code, scannedAt: new Date(NOW).toISOString(), verdict: "checked_in", ...extra });

test("batch: a verified pass is accepted at its scan time; replays are idempotent; another device's scan is a duplicate keeping the earliest time", async () => {
  const issued = await pass();
  const item = scan({ pass: withProof(issued.qr, NOW) }, { scannedAt: new Date(NOW).toISOString() });
  const first = await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [item] });
  assert.deepEqual(first.summary, { accepted: 1, duplicate: 0, rejected: 0, needsReview: 0 });
  assert.equal(first.results[0].displayName, "Asha");
  assert.equal(first.results[0].checkedInAt, new Date(NOW).toISOString());
  const again = await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [item] });
  assert.deepEqual(again.results, first.results);
  const earlier = NOW - 60_000;
  const other = await offline.batchCheckins(organizer, "ev1", { deviceId: "device-bbbb", checkins: [scan({ pass: withProof(issued.qr, earlier) }, { scannedAt: new Date(earlier).toISOString() })] });
  assert.equal(other.results[0].status, "duplicate");
  assert.equal(other.results[0].checkedInAt, new Date(earlier).toISOString());
  assert.equal(rowsOf("checkins").length, 1, "one check-in per member per event");
  assert.equal(rowsOf("checkins")[0].verificationMethod, "offline_pass");
  const audit = rowsOf("offline_checkins").find(row => row.deviceId === "device-aaaa");
  assert.equal(audit?.scannedAt, new Date(NOW).toISOString());
});

test("batch: conflict rules for the window, revocation, signatures, device proofs, the list and payment", async () => {
  const issued = await pass();
  const late = NOW + 3 * 3_600_000;
  const results = (await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [
    scan({ pass: withProof(issued.qr, late) }, { scannedAt: new Date(late).toISOString() }),
    scan({ pass: tamper(withProof(issued.qr, NOW)) }),
    scan({ pass: issued.qr }),
    scan({ pass: `NF-PASS:1.${"x".repeat(20)}.yy` }),
  ] })).results;
  assert.deepEqual(results.map(result => [result.status, result.code]), [
    ["rejected", "CHECKIN_CLOSED"], ["rejected", "CHECKIN_TOKEN_INVALID"], ["needs_review", "UNVERIFIED_DEVICE"], ["rejected", "CHECKIN_TOKEN_INVALID"],
  ]);
  const overridden = await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [scan({ pass: issued.qr }, { verdict: "override" })] });
  assert.equal(overridden.results[0].status, "accepted", "the organizer accepted the unverified-device warning");
});

test("batch: a pass revoked before the scan needs review; revoked after the scan is accepted", async () => {
  const issued = await pass();
  await offline.revokeOfflinePasses(viewer("asha"), {});
  const scannedBefore = Date.now() - 60_000;
  const before = await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [scan({ pass: withProof(issued.qr, scannedBefore) }, { scannedAt: new Date(scannedBefore).toISOString() })] });
  assert.equal(before.results[0].status, "accepted", "valid when scanned");
  await resetDb();
  member("asha"); member("organizer");
  seed("fitness_ids", { $id: "asha", userId: "asha", publicId: "NF-00000000000000AA", status: "active" });
  seedEvent("ev1", START, START + 3_600_000);
  await rsvp("ev1", "asha", 1);
  const fresh = await pass();
  await offline.revokeOfflinePasses(viewer("asha"), {});
  const scannedAfter = Date.now() + 60_000;
  const after = await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [scan({ pass: withProof(fresh.qr, scannedAfter) }, { scannedAt: new Date(scannedAfter).toISOString() })] });
  assert.deepEqual([after.results[0].status, after.results[0].code], ["needs_review", "CHECKIN_TOKEN_REVOKED"]);
});

test("batch: not on the list, unpaid, spot numbers, and the 72-hour and 500-item limits", async () => {
  member("ravi");
  seed("fitness_ids", { $id: "ravi", userId: "ravi", publicId: "NF-00000000000000BB", status: "active" });
  const ravi = (await offline.issueOfflinePass(viewer("ravi"), { devicePublicKey: device.raw })).pass;
  await rsvp("ev1", "neel", 3, { amount: 29900, paymentStatus: "pending" });
  member("neel");
  const results = (await offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: [
    scan({ pass: withProof(ravi.qr, NOW) }),
    scan({ seatNumber: 3 }),
    scan({ seatNumber: 3 }, { collected: 20000 }),
    scan({ seatNumber: 9 }),
  ] })).results;
  assert.deepEqual(results.map(result => [result.status, result.code ?? null, result.amountDue ?? null]), [
    ["rejected", "RSVP_REQUIRED", null], ["needs_review", "PAYMENT_DUE", 29900], ["accepted", null, 9900], ["rejected", "TICKET_NOT_FOUND", null],
  ]);
  await rejectsWith(offline.batchCheckins(organizer, "ev1", { deviceId: "device-aaaa", checkins: Array.from({ length: 501 }, () => scan({ seatNumber: 1 })) }), "PAYLOAD_TOO_LARGE");
  await rejectsWith(offline.batchCheckins(viewer("asha"), "ev1", { deviceId: "device-aaaa", checkins: [scan({ seatNumber: 1 })] }), "FORBIDDEN");
  seedEvent("old", NOW - 5 * 86_400_000, NOW - 5 * 86_400_000 + 3_600_000);
  await rejectsWith(offline.batchCheckins(organizer, "old", { deviceId: "device-aaaa", checkins: [scan({ seatNumber: 1 })] }), "BATCH_TOO_LATE");
});

test("an online scan of the new QR checks in through the desk's rules", async () => {
  const issued = await pass();
  await rejectsWith(offline.checkInWithPass(organizer, { eventId: "ev1", pass: issued.qr }), "UNVERIFIED_DEVICE");
  const result = await offline.checkInWithPass(organizer, { eventId: "ev1", pass: withProof(issued.qr, Date.now()) });
  assert.equal(result.alreadyCheckedIn, false);
  assert.equal(rowsOf("checkins")[0].verificationMethod, "organizer_pass");
  await offline.revokeOfflinePasses(viewer("asha"), {});
  await rejectsWith(offline.checkInWithPass(organizer, { eventId: "ev1", pass: withProof(issued.qr, Date.now()) }), "CHECKIN_TOKEN_REVOKED");
});
