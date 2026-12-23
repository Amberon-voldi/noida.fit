import "server-only";

import { createHash, createPrivateKey, createPublicKey, randomBytes, sign as signBytes, verify as verifyBytes, type KeyObject } from "node:crypto";
import { z } from "@/lib/zod";
import { appwriteCollections } from "@/lib/appwrite/config";
import { getAppwriteDocument, listAppwriteDocuments, Query as AppwriteQuery } from "@/lib/appwrite/database";
import { getAdminServices } from "@/lib/appwrite/server";
import { getOrganizerEvents } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { parseEventPrice } from "@/lib/pricing";
import { organizerClubs } from "@/lib/services/organizer-events";
import { giftGuests, guestHolderId, guestPassIdSchema, isGuestPassesConfigured, withGuestTable, type GuestPassState, type GuestRow } from "@/lib/services/gifts";
import {
  checkInMemberById, eventWindow, getOperatedEventForBatch, holderBySeat, isGuestHolder, offlineCheckIn, collectedSchema,
  type DeskAction, type OfflineOutcome,
} from "@/lib/services/participation";
import { DAY, isAdmin, parseInput, rateLimit, validation, type Viewer } from "@/lib/community/api";
import { featureOff, requireFeature } from "@/lib/community/config";
import { createRow, getRow, keyId, listRows, parseJson, putRow, Query, updateRow } from "@/lib/community/store";

/**
 * The long-lived offline .fit pass (docs § 6): `NF-PASS:1.<payload>.<sig>[.<proof>]`, signed with Ed25519 so an
 * organizer's phone verifies it with no signal, then uploads its scans in a batch. Keys come from
 * OFFLINE_PASS_SIGNING_KEYS (server secret, never NEXT_PUBLIC_): a JSON array of
 * `{ kid, privateKey (base64url 32-byte Ed25519 seed), notBefore?, notAfter? }`. The key whose window holds "now"
 * signs; every key still inside its window (or within a pass lifetime after it) is published for scanners.
 */

export const PASS_PREFIX = "NF-PASS:";
export const PASS_TTL_S = 14 * 86_400;
export const MAX_OFFLINE_HOURS = 72;
const SKEW_S = 300;
const PROOF_WINDOW_S = 120;
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

export interface PassPayload { v: 1; kid: string; u: string; f: string; n: string; iat: number; nbf: number; exp: number; jti: string; dk: string }

interface SigningKey { kid: string; privateKey: KeyObject; publicKey: string; notBefore: number; notAfter: number }

const keySchema = z.array(z.object({
  kid: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
  privateKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  notBefore: z.string().datetime({ offset: true }).optional(),
  notAfter: z.string().datetime({ offset: true }).optional(),
}).strict()).min(1).max(4);

let cachedKeys: { source: string; keys: SigningKey[] } | null = null;

function signingKeys(): SigningKey[] {
  const source = process.env.OFFLINE_PASS_SIGNING_KEYS?.trim() ?? "";
  if (!source) throw featureOff();
  if (cachedKeys?.source === source) return cachedKeys.keys;
  let parsed: z.infer<typeof keySchema>;
  try {
    parsed = keySchema.parse(JSON.parse(source));
  } catch {
    console.error("[Offline pass] OFFLINE_PASS_SIGNING_KEYS is malformed; offline passes are off.");
    throw featureOff();
  }
  const keys = parsed.map(entry => {
    const seed = Buffer.from(entry.privateKey, "base64url");
    const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: "der", type: "pkcs8" });
    const publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(SPKI_ED25519.length).toString("base64url");
    return { kid: entry.kid, privateKey, publicKey, notBefore: entry.notBefore ? Date.parse(entry.notBefore) : 0, notAfter: entry.notAfter ? Date.parse(entry.notAfter) : 253_402_214_400_000 };
  });
  cachedKeys = { source, keys };
  return keys;
}

function currentKey(now: number): SigningKey {
  const key = signingKeys().filter(item => item.notBefore <= now && now < item.notAfter).sort((a, b) => b.notBefore - a.notBefore)[0];
  if (!key) throw featureOff();
  return key;
}

const devicePublicKey = (raw: string): KeyObject => createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(raw, "base64url")]), format: "der", type: "spki" });

// ---- Parsing and verification (the scanner's checks 1–5, re-run on the server) ----

const payloadSchema = z.object({
  v: z.literal(1), kid: z.string().max(32), u: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/), f: z.string().max(40), n: z.string().max(40),
  iat: z.number().int(), nbf: z.number().int(), exp: z.number().int(), jti: z.string().regex(/^[A-Za-z0-9_-]{22}$/), dk: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).strict();

export interface ParsedPass { payload: PassPayload; signed: string; sig: Buffer; proof?: Buffer }

export function parsePass(qr: string): ParsedPass | null {
  const text = qr.trim();
  if (!text.startsWith(PASS_PREFIX) || text.length > 1024) return null;
  const parts = text.slice(PASS_PREFIX.length).split(".");
  if (parts[0] !== "1" || parts.length < 3 || parts.length > 4 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  try {
    const payload = payloadSchema.parse(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
    if (payload.exp - payload.nbf > PASS_TTL_S || payload.exp <= payload.nbf) return null;
    return { payload, signed: `1.${parts[1]}`, sig: Buffer.from(parts[2], "base64url"), ...(parts[3] ? { proof: Buffer.from(parts[3], "base64url") } : {}) };
  } catch {
    return null;
  }
}

/** Checks 1–3: a known key's valid signature, inside nbf − 5 min … exp + 5 min at `atMs`. */
export function verifyPassSignature(qr: string, atMs: number): PassPayload {
  const parsed = parsePass(qr);
  const invalid = () => new HttpError(400, "CHECKIN_TOKEN_INVALID", "This pass isn’t valid. Ask them to open their .fit ID again.");
  if (!parsed) throw invalid();
  const key = signingKeys().find(item => item.kid === parsed.payload.kid);
  if (!key || parsed.sig.length !== 64) throw invalid();
  const ok = verifyBytes(null, Buffer.from(parsed.signed, "ascii"), createPublicKey(key.privateKey), parsed.sig);
  if (!ok) throw invalid();
  const at = Math.floor(atMs / 1000);
  if (at < parsed.payload.nbf - SKEW_S || at > parsed.payload.exp + SKEW_S) throw new HttpError(410, "CHECKIN_TOKEN_EXPIRED", "This pass has expired. Ask them to refresh their .fit ID when they have signal.");
  return parsed.payload;
}

/** Check 5: the proof of possession was made by the device the pass was issued to, within ± 2 min of `atMs`. */
export function verifyProof(qr: string, atMs: number): boolean {
  const parsed = parsePass(qr);
  if (!parsed?.proof || parsed.proof.length !== 68) return false;
  const ts = parsed.proof.readUInt32BE(0);
  if (Math.abs(ts - atMs / 1000) > PROOF_WINDOW_S) return false;
  try {
    const message = Buffer.concat([Buffer.from("NF-PROOF", "ascii"), parsed.proof.subarray(0, 4), Buffer.from(parsed.payload.jti, "ascii")]);
    return verifyBytes(null, message, devicePublicKey(parsed.payload.dk), parsed.proof.subarray(4));
  } catch {
    return false;
  }
}

// ---- Storage ----

interface PassRow {
  userId: string;
  kind: "pass" | "member";
  jti?: string | null;
  kid?: string | null;
  deviceName?: string | null;
  issuedAt: string;
  expiresAt?: string | null;
  revokedAt?: string | null;
  /** Member rows: every pass issued before this (epoch seconds) is revoked. */
  revokedBefore?: number | null;
  updatedAt: string;
}
const passRowId = (jti: string) => `op_${jti}`;
const memberRowId = (userId: string) => keyId("or_", userId);

/** When the pass was revoked (ms), or null: its own revocation, or the member's "revoke everything before". */
export async function revokedAt(payload: PassPayload): Promise<number | null> {
  const [own, member] = await Promise.all([getRow<PassRow>("offlinePasses", passRowId(payload.jti)), getRow<PassRow>("offlinePasses", memberRowId(payload.u))]);
  const times: number[] = [];
  if (own?.revokedAt) times.push(Date.parse(own.revokedAt));
  if (member?.revokedBefore && payload.iat < member.revokedBefore) times.push(member.revokedBefore * 1000);
  return times.length ? Math.min(...times) : null;
}

// ---- Issuing and revoking (the member) ----

export const passRequestSchema = z.object({
  devicePublicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "An Ed25519 public key, 32 bytes base64url"),
  deviceName: z.string().trim().max(60).optional(),
}).strict();

export async function issueOfflinePass(viewer: Viewer, value: unknown, now = Date.now()) {
  requireFeature("offlineCheckin");
  const input = parseInput(passRequestSchema, value);
  try { devicePublicKey(input.devicePublicKey); } catch { throw validation({ devicePublicKey: "Not a valid Ed25519 public key" }); }
  if (process.env.OFFLINE_PASS_REQUIRE_VERIFIED_EMAIL === "true" && viewer.emailVerified === false) {
    throw new HttpError(403, "EMAIL_UNVERIFIED", "Verify your email first, then fetch your offline pass.");
  }
  rateLimit("offline-pass", viewer.id, 10, DAY, now);
  const [identity, profile] = await Promise.all([
    getAppwriteDocument<{ userId: string; publicId: string; status: string }>(appwriteCollections.fitnessIds, viewer.id),
    getAppwriteDocument<{ displayName?: string }>(appwriteCollections.profiles, viewer.id),
  ]);
  if (!identity || identity.status !== "active") throw new HttpError(409, "FITNESS_ID_UNAVAILABLE", "Your .fit ID could not be found. Sign in again to finish setting up.");
  const key = currentKey(now);
  const iat = Math.floor(now / 1000);
  const payload: PassPayload = {
    v: 1, kid: key.kid, u: viewer.id, f: identity.publicId, n: (profile?.displayName?.trim() || "NOIDA.FIT member").slice(0, 40),
    iat, nbf: iat, exp: iat + PASS_TTL_S, jti: randomBytes(16).toString("base64url"), dk: input.devicePublicKey,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = signBytes(null, Buffer.from(`1.${encoded}`, "ascii"), key.privateKey).toString("base64url");
  const token = `1.${encoded}.${sig}`;
  const at = new Date(now).toISOString();
  await createRow<PassRow>("offlinePasses", passRowId(payload.jti), {
    userId: viewer.id, kind: "pass", jti: payload.jti, kid: key.kid, deviceName: input.deviceName ?? null, issuedAt: at,
    expiresAt: new Date(payload.exp * 1000).toISOString(), revokedAt: null, updatedAt: at,
  });
  return { pass: { token, qr: `${PASS_PREFIX}${token}`, kid: key.kid, notBefore: new Date(payload.nbf * 1000).toISOString(), expiresAt: new Date(payload.exp * 1000).toISOString() } };
}

export async function revokeOfflinePasses(viewer: Viewer, value: unknown, now = Date.now()): Promise<{ revoked: number }> {
  requireFeature("offlineCheckin");
  const { jti } = parseInput(z.object({ jti: z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional() }).strict(), value);
  const at = new Date(now).toISOString();
  if (jti) {
    const row = await getRow<PassRow>("offlinePasses", passRowId(jti));
    if (!row || row.userId !== viewer.id || row.revokedAt) return { revoked: 0 };
    await updateRow<PassRow>("offlinePasses", row.$id, { revokedAt: at, updatedAt: at });
    return { revoked: 1 };
  }
  return { revoked: await revokeAllPasses(viewer.id, now) };
}

/** Every pass the member holds stops working (sign out everywhere, password change, sign-out of the last device). */
export async function revokeAllPasses(userId: string, now = Date.now()): Promise<number> {
  const at = new Date(now).toISOString();
  const rows = await listRows<PassRow>("offlinePasses", [Query.equal("userId", userId), Query.equal("kind", "pass")]);
  const live = rows.filter(row => !row.revokedAt && Date.parse(row.expiresAt ?? "") > now - SKEW_S * 1000);
  for (const row of live) await updateRow<PassRow>("offlinePasses", row.$id, { revokedAt: at, updatedAt: at });
  await putRow<PassRow>("offlinePasses", memberRowId(userId), { userId, kind: "member", issuedAt: at, revokedBefore: Math.floor(now / 1000) + 1, updatedAt: at });
  return live.length;
}

/** Best effort, for hooks outside the feature (password change): nothing happens while offline passes are off. */
export async function revokeAllPassesQuietly(userId: string): Promise<void> {
  try {
    if (process.env.OFFLINE_PASS_SIGNING_KEYS?.trim()) await revokeAllPasses(userId);
  } catch (error) {
    console.error("[Offline pass] Revoking passes failed", error instanceof HttpError ? error.code : "unknown");
  }
}

// ---- What the scanner downloads ----

async function canOrganizeAnything(viewer: Viewer): Promise<boolean> {
  if (isAdmin(viewer)) return true;
  const [events, clubs] = await Promise.all([getOrganizerEvents(viewer.id), organizerClubs({ id: viewer.id, labels: viewer.labels })]);
  return events.length > 0 || clubs.length > 0;
}

export async function checkinKeys(viewer: Viewer, since: string | null, now = Date.now()) {
  requireFeature("offlineCheckin");
  if (!(await canOrganizeAnything(viewer))) throw new HttpError(403, "FORBIDDEN", "Only organizers can scan offline.");
  let sinceMs = 0;
  if (since) {
    sinceMs = Number(Buffer.from(since, "base64url").toString("utf8"));
    if (!Number.isFinite(sinceMs) || sinceMs < 0 || sinceMs > now + 60_000) throw validation({ since: "Invalid cursor" });
  }
  const keys = signingKeys().filter(key => key.notAfter + PASS_TTL_S * 1000 > now).map(key => ({
    kid: key.kid, alg: "Ed25519" as const, publicKey: key.publicKey, notBefore: new Date(key.notBefore).toISOString(), notAfter: new Date(key.notAfter).toISOString(),
  }));
  const rows = await listRows<PassRow>("offlinePasses", [Query.greaterThan("updatedAt", new Date(sinceMs).toISOString())]);
  const jtis = rows.filter(row => row.kind === "pass" && row.revokedAt && row.jti && Date.parse(row.expiresAt ?? "") + SKEW_S * 1000 > now).map(row => row.jti!);
  const members = rows.filter(row => row.kind === "member" && row.revokedBefore).map(row => ({ u: row.userId, revokedBefore: row.revokedBefore! }));
  return {
    keys, revoked: { jtis, members }, cursor: Buffer.from(String(now)).toString("base64url"),
    maxOfflineHours: MAX_OFFLINE_HOURS, fetchedAt: new Date(now).toISOString(),
  };
}

const organizerOnly = (error: unknown): never => {
  if (error instanceof HttpError && error.code === "ORGANIZER_REQUIRED") throw new HttpError(403, "FORBIDDEN", "Only this session’s organizers can do that.");
  if (error instanceof HttpError && error.code === "EVENT_NOT_FOUND") throw new HttpError(404, "NOT_FOUND", "That session wasn’t found.");
  if (error instanceof z.ZodError) throw new HttpError(404, "NOT_FOUND", "That session wasn’t found.");
  throw error;
};

interface RsvpRow { userId: string; status: string; seatNumber?: number; amount?: number; paymentStatus?: string }

/** The guest list for the scanner: no emails or phone numbers, only what checks 6–9 need. */
export async function eventRoster(viewer: Viewer, eventId: string) {
  requireFeature("offlineCheckin");
  const { event } = await getOperatedEventForBatch(viewer, eventId).catch(organizerOnly);
  const window = eventWindow(event);
  const [rsvps, checkins, guests] = await Promise.all([
    listAppwriteDocuments<RsvpRow>(appwriteCollections.rsvps, [AppwriteQuery.equal("eventId", event.$id)]),
    listAppwriteDocuments<{ userId: string; timestamp: string }>(appwriteCollections.checkins, [AppwriteQuery.equal("eventId", event.$id)]),
    giftGuests([event.$id]),
  ]);
  const confirmed = rsvps.filter(row => row.status === "confirmed");
  const members = confirmed.filter(row => !isGuestHolder(row.userId));
  const ids = members.map(row => row.userId);
  const profiles = new Map<string, { displayName?: string; avatarUrl?: string }>();
  for (let index = 0; index < ids.length; index += 100) {
    for (const row of await listAppwriteDocuments<{ displayName?: string; avatarUrl?: string }>(appwriteCollections.profiles, [AppwriteQuery.equal("$id", ids.slice(index, index + 100))])) profiles.set(row.$id, row);
  }
  const checkedIn = new Map(checkins.map(row => [row.userId, row.timestamp]));
  const payload = parseJson<{ price?: string; lateSignup?: boolean; openEnded?: boolean }>(event.payload, {});
  const pricing = parseEventPrice(payload.price);
  const closes = window.closesAt;
  const guestPasses = confirmed.filter(row => isGuestHolder(row.userId) && guests.has(row.userId)).map(row => {
    const guest = guests.get(row.userId)!;
    const state: GuestPassState = checkedIn.has(row.userId) ? "checked-in" : event.status === "cancelled" ? "cancelled" : closes <= Date.now() ? "ended" : "valid";
    return { id: guest.pass, name: guest.name, ...(Number.isSafeInteger(row.seatNumber) ? { seatNumber: row.seatNumber } : {}), state };
  });
  const roster = {
    eventId: event.$id, startsAt: event.startsAt, ...(event.endsAt ? { endsAt: event.endsAt } : {}),
    checkInOpensAt: new Date(window.opensAt).toISOString(), checkInClosesAt: new Date(window.closesAt).toISOString(),
    attendees: members.map(row => ({
      u: row.userId,
      displayName: (profiles.get(row.userId)?.displayName?.trim() || "NOIDA.FIT member").slice(0, 120),
      ...(profiles.get(row.userId)?.avatarUrl ? { avatarUrl: profiles.get(row.userId)!.avatarUrl } : {}),
      ...(Number.isSafeInteger(row.seatNumber) ? { seatNumber: row.seatNumber } : {}),
      amountDue: row.amount && row.paymentStatus !== "paid" ? row.amount : 0,
      ...(checkedIn.has(row.userId) ? { checkedInAt: checkedIn.get(row.userId) } : {}),
    })).sort((a, b) => (a.seatNumber ?? 1e9) - (b.seatNumber ?? 1e9)),
    guestPasses,
    priceForWalkIn: payload.lateSignup ? (pricing.kind === "paid" ? pricing.amount : 0) : null,
  };
  const version = createHash("sha256").update(JSON.stringify(roster)).digest("base64url").slice(0, 16);
  return { ...roster, version };
}

// ---- The batch upload ----

const checkinSchema = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  code: z.union([
    z.object({ pass: z.string().max(1024) }).strict(),
    z.object({ guestPass: z.string().max(64) }).strict(),
    z.object({ seatNumber: z.number().int().min(1).max(100_000) }).strict(),
  ]),
  scannedAt: z.string().datetime({ offset: true }),
  verdict: z.enum(["checked_in", "override"]),
  register: z.literal(true).optional(),
  gift: z.literal(true).optional(),
  collected: collectedSchema.optional(),
}).strict();
export const batchSchema = z.object({
  deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  checkins: z.array(checkinSchema).min(1).max(500),
  rosterVersion: z.string().max(64).optional(),
  clockOffsetMs: z.number().int().min(-7 * 86_400_000).max(7 * 86_400_000).optional(),
}).strict();

type BatchResult = { clientId: string; status: "accepted" | "duplicate" | "rejected" | "needs_review"; code?: string; checkedInAt?: string; displayName?: string; amountDue?: number };

interface OfflineCheckinRow {
  eventId: string; deviceId: string; clientId: string; userId?: string | null; status: string; code?: string | null;
  scannedAt: string; operatorId: string; result: string; flags: string; createdAt: string;
}

async function memberName(userId: string): Promise<string> {
  const profile = await getAppwriteDocument<{ displayName?: string }>(appwriteCollections.profiles, userId).catch(() => null);
  return (profile?.displayName?.trim() || "NOIDA.FIT member").slice(0, 120);
}

export async function batchCheckins(viewer: Viewer, eventId: string, value: unknown, now = Date.now()): Promise<{ results: BatchResult[]; summary: Record<"accepted" | "duplicate" | "rejected" | "needsReview", number> }> {
  requireFeature("offlineCheckin");
  if (value && typeof value === "object" && Array.isArray((value as { checkins?: unknown }).checkins) && (value as { checkins: unknown[] }).checkins.length > 500) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Upload at most 500 check-ins at a time.");
  }
  const input = parseInput(batchSchema, value);
  const { event, window } = await getOperatedEventForBatch(viewer, eventId).catch(organizerOnly);
  if (now > Date.parse(event.endsAt) + MAX_OFFLINE_HOURS * 3_600_000) throw new HttpError(409, "BATCH_TOO_LATE", "These check-ins arrived more than 72 hours after the session ended, so they can’t be recorded.");
  const results: BatchResult[] = [];
  for (const item of input.checkins) {
    const rowId = keyId("oc_", event.$id, input.deviceId, item.clientId);
    const previous = await getRow<OfflineCheckinRow>("offlineCheckins", rowId);
    if (previous) { results.push(parseJson<BatchResult>(previous.result, { clientId: item.clientId, status: "duplicate" })); continue; }
    const at = Date.parse(item.scannedAt) - (input.clockOffsetMs ?? 0);
    const flags: Record<string, unknown> = {};
    let holderId: string | null = null, displayName: string | undefined, outcome: OfflineOutcome | null = null, method = "offline_pass";
    try {
      if ("pass" in item.code) {
        const payload = verifyPassSignature(item.code.pass, at);
        const revoked = await revokedAt(payload);
        if (revoked !== null && revoked <= at) outcome = { status: "needs_review", code: "CHECKIN_TOKEN_REVOKED" };
        else if (revoked !== null) flags.revokedAfterScan = new Date(revoked).toISOString();
        if (!verifyProof(item.code.pass, at)) {
          flags.unverifiedDevice = true;
          if (item.verdict !== "override" && !outcome) outcome = { status: "needs_review", code: "UNVERIFIED_DEVICE" };
        }
        holderId = payload.u;
        displayName = await memberName(payload.u);
      } else if ("guestPass" in item.code) {
        method = "offline_guest";
        const passId = item.code.guestPass.replace(/^NF-GUEST:/, "");
        const row = guestPassIdSchema.safeParse(passId).success && isGuestPassesConfigured() ? await withGuestTable(table => getAppwriteDocument<GuestRow>(table, passId)) : null;
        if (!row || row.eventId !== event.$id) outcome = { status: "rejected", code: "RSVP_REQUIRED" };
        else { holderId = guestHolderId(row.eventId, row.phone); displayName = row.name; }
      } else {
        method = "offline_seat";
        holderId = await holderBySeat(event.$id, item.code.seatNumber);
        if (!holderId) outcome = { status: "rejected", code: "TICKET_NOT_FOUND" };
        else displayName = isGuestHolder(holderId) ? "Guest" : await memberName(holderId);
      }
      if (holderId && !isGuestHolder(holderId) && !outcome) {
        const account = await getAdminServices().users.get({ userId: holderId }).catch(() => null);
        if (!account?.status) outcome = { status: "rejected", code: "MEMBER_UNAVAILABLE" };
      }
      if (!outcome && holderId) {
        const desk: DeskAction = { ...(item.register ? { register: true } : {}), ...(item.gift ? { gift: true } : {}), ...(item.collected !== undefined ? { collected: item.collected } : {}) };
        outcome = await offlineCheckIn(viewer, event, window, holderId, at, desk, method);
      }
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      outcome = { status: "rejected", code: error.code };
    }
    const final = outcome ?? { status: "rejected" as const, code: "CHECKIN_TOKEN_INVALID" };
    const result: BatchResult = {
      clientId: item.clientId, status: final.status,
      ...("code" in final ? { code: final.code } : {}),
      ...("checkedInAt" in final ? { checkedInAt: final.checkedInAt } : {}),
      ...(displayName ? { displayName } : {}),
      ...(final.amountDue !== undefined ? { amountDue: final.amountDue } : {}),
    };
    if (Object.keys(flags).length) console.info("[Offline check-in] Flagged scan", { eventId: event.$id, deviceId: input.deviceId, status: result.status, ...flags });
    await createRow<OfflineCheckinRow>("offlineCheckins", rowId, {
      eventId: event.$id, deviceId: input.deviceId, clientId: item.clientId, userId: holderId, status: result.status, code: result.code ?? null,
      scannedAt: new Date(Number.isFinite(at) ? at : now).toISOString(), operatorId: viewer.id, result: JSON.stringify(result), flags: JSON.stringify(flags), createdAt: new Date(now).toISOString(),
    });
    results.push(result);
  }
  const count = (status: BatchResult["status"]) => results.filter(result => result.status === status).length;
  return { results, summary: { accepted: count("accepted"), duplicate: count("duplicate"), rejected: count("rejected"), needsReview: count("needs_review") } };
}

// ---- Online scans of the new QR (POST /api/check-in/organizer with { pass }) ----

export const passCheckInSchema = z.object({
  eventId: z.string().trim().min(1).max(36).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
  pass: z.string().trim().startsWith(PASS_PREFIX).max(1024),
  /** The organizer accepted an unverified device (no proof: an older app). */
  override: z.literal(true).optional(),
  register: z.literal(true).optional(),
  gift: z.literal(true).optional(),
  collected: collectedSchema.optional(),
}).strict();

export async function checkInWithPass(operator: Viewer, input: z.infer<typeof passCheckInSchema>) {
  requireFeature("offlineCheckin");
  const now = Date.now();
  const payload = verifyPassSignature(input.pass, now);
  if ((await revokedAt(payload)) !== null) throw new HttpError(403, "CHECKIN_TOKEN_REVOKED", "This pass was switched off. Ask them to open their .fit ID with signal for a fresh one.");
  if (!input.override && !verifyProof(input.pass, now)) {
    throw new HttpError(409, "UNVERIFIED_DEVICE", `Unverified device: check this is ${payload.n}, then check them in anyway.`, undefined, { name: payload.n });
  }
  const result = await checkInMemberById(operator, input.eventId, payload.u, { register: input.register, gift: input.gift, collected: input.collected });
  return { ...result, displayName: payload.n };
}
