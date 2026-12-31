import "server-only";

import { randomBytes } from "node:crypto";
import { ID, Messaging } from "node-appwrite";
import { after } from "next/server";
import { z } from "@/lib/zod";
import type { AuthUser } from "@/lib/auth";
import { configuredId } from "@/lib/appwrite/config";
import { createAppwriteDocument, deleteAppwriteDocument, getAppwriteDocument, listAppwriteDocuments, Query, updateAppwriteDocument, type AppwriteDocument } from "@/lib/appwrite/database";
import { appwriteErrorCause } from "@/lib/appwrite/errors";
import { getAdminClient } from "@/lib/appwrite/server";
import { csvLine } from "@/lib/guest-csv";
import { couponIdOf, couponTag, couponUses, quoteCoupon, type StoredCoupon } from "@/lib/coupons";
import { HttpError } from "@/lib/http";
import { sniffImageType } from "@/lib/media";
import { deleteS3Private, deleteS3PrivateStrict, getS3Private, isS3Media, putS3Private } from "@/lib/media-s3";
import { claimOnce } from "@/lib/metrics";
import { assertPayableEmail, assertPayuConfigured, isPayuConfigured, newTxnId, payuCheckoutForm, type PayuCheckoutForm } from "@/lib/payments/payu";
import { normalizeIndianMobile } from "@/lib/phone";
import { formatInr, ticketHoldEndsAt } from "@/lib/pricing";
import { claimNotice } from "@/lib/services/booking-notices";
import { listFriends, type FriendPass } from "@/lib/services/friends";
import { holderBySeat, removeFreeCodeTicket, releaseTournamentSeat, rsvpDocumentId } from "@/lib/services/participation";
import { FREE_COUPON_REF, ticketRefTags } from "@/lib/ticket-tiers";
import type { OrganizerRegistration } from "@/types/organizer";
import { getTournamentSetup, partnerHolder, passHolder, samePlayer, seatsFor, syncTournamentSeats, type SeatedRegistration, type TournamentSetup } from "./event";
import { bbqProblem, categoryById, partnersOf, EARLY_BIRD, ENTRY_FEES, entryProblem, needsGuardian, needsRatingCheck, quote, TOURNAMENT, TOURNAMENT_ID, type CodeTerms, type EntryFees, type MyRegistration, type Player, type RegistrationInput } from "./winter-rally";

/** Amplify refuses request bodies over about 4.5 MB; the page shrinks photos well below this. */
export const ID_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
/** Every ID photo in one registration together: the hosting caps a request a little above this. */
export const ID_PHOTOS_MAX_TOTAL = 5 * 1024 * 1024;
const RETURN_PATH = "/api/payments/payu/return";
/** PayU carries this as udf1, where an event's ID goes for tickets. */
export const registrationIdSchema = z.string().regex(/^wr2_[a-f0-9]{24}$/);
export const isRegistrationId = (value: unknown): value is string => registrationIdSchema.safeParse(value).success;

/** `free`: a discount code covered it all (the amount column can't hold 0). `holder`: whose event seat its lead player has. */
type Details = Pick<RegistrationInput, "lead" | "entries" | "guardian" | "idRead" | "partnerIdReads"> & { free?: true; holder?: string;
  /** Where each partner's ID photo is stored, in partnersOf(entries) order; "" once deleted. */
  partnerIdFiles?: string[] };
/** The registering player's ID photo, and one for each partner in partnersOf(entries) order. */
export interface IdPhotos { lead: unknown; partners?: unknown[] }
interface Row { tournament: string; userId: string; status: string; name: string; phone: string; email: string; amount: number; paymentRef?: string; idFile?: string; payload: string; createdAt: string }
type StoredRow = AppwriteDocument<Row>;
type Member = Pick<AuthUser, "id" | "name" | "email">;

const NOT_READY = () => new HttpError(503, "TOURNAMENT_NOT_CONFIGURED", "Online registration isn’t open yet");
const table = () => configuredId(process.env.NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID) || "tournament_entries";
/** Appwrite reports a table the setup hasn't created yet as collection_not_found. */
async function withTable<T>(run: (id: string) => Promise<T>): Promise<T> {
  try { return await run(table()); } catch (error) {
    if (typeof error === "object" && error !== null && "type" in error && error.type === "collection_not_found") throw NOT_READY();
    throw error;
  }
}

/** Registration is open, and the table, photo storage and PayU are all there. */
export async function isRegistrationReady(setup?: TournamentSetup): Promise<boolean> {
  if ((setup ?? await getTournamentSetup()).state !== "open" || !isS3Media() || !isPayuConfigured()) return false;
  return withTable(id => listAppwriteDocuments(id, [Query.limit(1)])).then(() => true, () => false);
}

function normalizePlayer(player: Player): Player {
  const phone = normalizeIndianMobile(player.phone);
  if (!phone) throw new HttpError(400, "PHONE_INVALID", `Enter a 10-digit Indian mobile number for ${player.name}`);
  return { ...player, phone };
}

/** Rechecks every rule on the server and normalizes phone numbers. */
export function checkRegistration(input: RegistrationInput, fees: EntryFees = ENTRY_FEES, coupon?: CodeTerms | null, early = false): Details & { amount: number } {
  const lead = normalizePlayer(input.lead);
  const seen = new Set<string>();
  const entries = input.entries.map(entry => {
    const category = categoryById(entry.category);
    if (!category || seen.has(entry.category)) throw new HttpError(400, "CATEGORY_INVALID", "Choose each category once");
    seen.add(entry.category);
    const partner = entry.partner && normalizePlayer(entry.partner);
    const problem = entryProblem(category, lead, partner);
    if (problem) throw new HttpError(400, "NOT_ELIGIBLE", `${category.group} ${category.name}: ${problem}`);
    return { ...entry, ...(partner ? { partner } : {}) };
  });
  const bbq = bbqProblem(lead, entries);
  if (bbq) throw new HttpError(400, "BBQ_MISMATCH", bbq);
  // Each player's event seat and pass go by their number.
  const players = [lead, ...entries.flatMap(entry => entry.partner ?? [])];
  if (players.some(a => players.some(b => a.phone === b.phone && !samePlayer(a, b)))) throw new HttpError(400, "PHONE_REPEATED", "Each player needs their own mobile number. For a child, use a parent’s number that no other player here has given.");
  let guardian: Details["guardian"];
  if (needsGuardian(lead, entries)) {
    const phone = input.guardian && normalizeIndianMobile(input.guardian.phone);
    if (!input.guardian || !phone) throw new HttpError(400, "GUARDIAN_REQUIRED", "A parent or guardian’s name and mobile number are needed for players under 18");
    guardian = { name: input.guardian.name, phone };
  }
  const price = quote(entries, fees, coupon, early);
  if (!price) throw NOT_READY();
  if (price.total !== input.amount) throw new HttpError(409, "PRICE_CHANGED", `The total is ${formatInr(price.total)}. Reload the page and check it before paying.`);
  return { lead, entries, ...(guardian ? { guardian } : {}), ...(input.idRead ? { idRead: input.idRead } : {}), ...(input.partnerIdReads ? { partnerIdReads: input.partnerIdReads.slice(0, partnersOf(entries).length) } : {}), amount: price.total };
}

async function readIdPhoto(file: unknown, whose = "your"): Promise<{ bytes: Uint8Array; type: string }> {
  if (!(file instanceof Blob) || file.size === 0) throw new HttpError(400, "ID_REQUIRED", `Add a photo of ${whose} ID`);
  if (file.size > ID_PHOTO_MAX_BYTES) throw new HttpError(413, "MEDIA_TOO_LARGE", "The ID photo must be 4 MB or smaller");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") throw new HttpError(400, "ID_TYPE", "The ID must be a JPEG, PNG or WebP photo");
  return { bytes, type };
}

function checkoutFor(id: string, user: Member, amount: number, phone: string, origin: string): PayuCheckoutForm {
  return payuCheckoutForm({ txnid: newTxnId(), amount, productinfo: `${TOURNAMENT.name} registration`, firstname: user.name, email: user.email, phone, returnUrl: `${origin}${RETURN_PATH}`, eventId: id, userId: user.id });
}

function assertOpen({ state }: TournamentSetup): void {
  if (state === "closed") throw new HttpError(409, "REGISTRATION_CLOSED", "Online registration has closed");
  if (state === "soon") throw NOT_READY();
}

/** Registrations that count towards a code's limit, in the shape event tickets have: paid ones, and unpaid ones for as long as a seat hold lasts. */
type CodeUse = { status: string; paymentRef?: string; userId: string; createdAt: string };
const liveUse = (row: { status: string; createdAt?: string }) => row.status === "confirmed" || (row.status === "pending" && ticketHoldEndsAt(String(row.createdAt)) > Date.now());
/** Early-bird places left: the offer runs until EARLY_BIRD.places registrations are paid. */
export async function earlyBirdLeft(): Promise<number> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  return Math.max(0, EARLY_BIRD.places - rows.filter(row => row.status === "paid").length);
}

export async function registrationCodeUses(): Promise<CodeUse[]> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  return rows.map(row => ({ status: row.status === "paid" ? "confirmed" : row.status, paymentRef: row.paymentRef || undefined, userId: row.userId, createdAt: row.createdAt }));
}

/** The code a member typed, checked against its expiry and limit. Their own unpaid tries don't count against them. */
export async function findCode(userId: string, typed: string, { coupons }: Pick<TournamentSetup, "coupons">): Promise<StoredCoupon & { label: string; typed: string }> {
  const uses = couponUses((await registrationCodeUses()).filter(row => row.status === "confirmed" || row.userId !== userId), liveUse);
  // Any price does here: the discount itself is worked out by quote(), on entry fees only.
  const { couponId, label, code } = quoteCoupon(coupons, typed, 1_000_000_00, uses);
  return { ...coupons.find(item => item.id === couponId)!, label, typed: code };
}

/** For the form: a code's terms. Changes nothing; it is checked again on registering. */
export async function quoteRegistrationCode(userId: string, typed: string) {
  const setup = await getTournamentSetup();
  assertOpen(setup);
  const { kind, value, label, typed: code } = await findCode(userId, typed, setup);
  return { code, kind, value, label };
}

/** Registered with nothing to pay. */
export interface FreeRegistration { free: true }

/** Saves the registration (unpaid) with its ID photo, and returns PayU's signed form. Only PayU's record marks it paid, unless a discount code left nothing to pay. */
const STEP_FAILED = {
  setup: "We couldn’t load the tournament details",
  row: "We couldn’t save your registration",
  photo: "We couldn’t store the ID photos",
  payment: "We couldn’t start the payment",
} as const;

/**
 * Runs one step of saving a registration. A failure that isn't already a message for the player is logged by step and
 * cause (an error type such as "document_invalid_structure" or "AccessDenied": never its text or the player's details)
 * and told to the player with that step and cause, so a screenshot says what broke.
 */
async function step<T>(name: keyof typeof STEP_FAILED, run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (error) {
    if (error instanceof HttpError) throw error;
    const cause = appwriteErrorCause(error).replace(/[^\w .-]/g, "").slice(0, 60);
    console.error("[Tournament] Registration step failed", { step: name, cause });
    throw new HttpError(503, "REGISTRATION_STEP_FAILED", `${STEP_FAILED[name]}. Nothing was charged; please try again in a minute. (${name}: ${cause})`);
  }
}

export async function startRegistration(user: Member, input: RegistrationInput, photos: IdPhotos, origin: string, given?: EntryFees, early?: boolean): Promise<PayuCheckoutForm | FreeRegistration> {
  const setup = await step("setup", getTournamentSetup);
  assertOpen(setup);
  if (!isS3Media()) throw NOT_READY();
  const coupon = input.coupon ? await step("setup", () => findCode(user.id, input.coupon!, setup)) : null;
  // Counted now: someone who started while places were left but pays after they've gone still has the early price.
  const earlyBird = early ?? await step("setup", earlyBirdLeft) > 0;
  const { amount, ...checked } = checkRegistration(input, given ?? setup.fees, coupon, earlyBird);
  const free = amount === 0;
  if (!free) { assertPayuConfigured(); assertPayableEmail(user.email); }
  const photo = await readIdPhoto(photos.lead);
  const partners = partnersOf(checked.entries);
  const partnerPhotos: { bytes: Uint8Array; type: string }[] = [];
  for (const [index, partner] of partners.entries()) partnerPhotos.push(await readIdPhoto(photos.partners?.[index], `${partner.name}’s`));
  const collection = table();
  const id = `wr2_${randomBytes(12).toString("hex")}`;
  const idFile = `tournament-ids/${id}`;
  const partnerIdFiles = partners.map((_, index) => `${idFile}-p${index}`);
  const details: Details = { ...checked, ...(partnerIdFiles.length ? { partnerIdFiles } : {}), ...(free ? { free } : {}) };
  // The row goes first and names the photo, so no ID photo can ever be stored without a row the cleanup job will find.
  await step("row", () => withTable(() => createAppwriteDocument<Row>(collection, {
    tournament: TOURNAMENT_ID, userId: user.id, status: "pending", name: details.lead.name, phone: details.lead.phone, email: user.email,
    amount: amount || 1, ...(coupon ? { paymentRef: couponTag(coupon.id) } : {}), idFile, payload: JSON.stringify(details), createdAt: new Date().toISOString(),
  } as Row, id)));
  try {
    await step("photo", async () => {
      await putS3Private(idFile, photo.bytes, photo.type);
      for (const [index, file] of partnerIdFiles.entries()) await putS3Private(file, partnerPhotos[index].bytes, partnerPhotos[index].type);
    });
  } catch (error) {
    // Nothing half-saved is left behind: the photos that did store, then the row (it holds a seat and a code use).
    await Promise.all([idFile, ...partnerIdFiles].map(file => deleteS3Private(file)));
    await deleteAppwriteDocument(collection, id).catch(() => undefined);
    throw error;
  }
  if (free) return step("payment", () => confirmFree(id));
  return step("payment", async () => checkoutFor(id, user, amount, details.lead.phone, origin));
}

/** Pays for a registration the member saved but didn't finish paying for. */
export async function resumePayment(user: Member, id: string, origin: string): Promise<PayuCheckoutForm | FreeRegistration> {
  const setup = await getTournamentSetup();
  assertOpen(setup);
  const row = await withTable(collection => getAppwriteDocument<Row>(collection, id));
  if (!row || row.userId !== user.id) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found");
  if (row.status === "paid") throw new HttpError(409, "ALREADY_PAID", "This registration is already paid for");
  if (row.status !== "pending") throw new HttpError(409, "REGISTRATION_CANCELLED", "This registration was cancelled. Please register again.");
  // The ID photo may have failed to save after the row did: such a registration can't be paid for.
  if (!row.idFile || !await getS3Private(row.idFile)) throw new HttpError(409, "ID_REQUIRED", "The ID photo didn’t save. Please register again.");
  // Its code must still be good once the first try has run out: limits and expiry apply to late payers too.
  const couponId = couponIdOf(row.paymentRef);
  if (couponId && !liveUse(row)) {
    const coupon = setup.coupons.find(item => item.id === couponId);
    const used = couponUses((await registrationCodeUses()).filter(use => use.status === "confirmed" || use.userId !== user.id), liveUse).get(couponId) ?? 0;
    if (!coupon || coupon.paused || (coupon.expiresAt && Date.parse(coupon.expiresAt) <= Date.now()) || (coupon.maxUses !== undefined && used >= coupon.maxUses)) throw new HttpError(409, "COUPON_EXPIRED", "The discount code on this registration can’t be used any more. Please register again.");
    await updateAppwriteDocument<Partial<Row>>(table(), id, { createdAt: new Date().toISOString() });
  }
  if (details(row).free) return confirmFree(id);
  assertPayableEmail(user.email);
  return checkoutFor(id, user, row.amount, row.phone, origin);
}

const details = (row: Row) => JSON.parse(row.payload) as Details;
const amountOf = (row: Row) => details(row).free ? 0 : row.amount;
const label = (id: string) => { const category = categoryById(id); return category ? `${category.group} ${category.name}` : id; };

export async function myRegistrations(userId: string): Promise<MyRegistration[]> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("userId", userId)])).catch(() => []);
  return rows.filter(row => row.tournament === TOURNAMENT_ID && row.status !== "cancelled").map(row => ({ id: row.$id, name: row.name, status: row.status === "paid" ? "paid" as const : "pending" as const, amount: amountOf(row), categories: details(row).entries.map(entry => label(entry.category)) }));
}

/** Check-in passes for the people a member registered with them. Theirs is their .fit ID. */
export async function myPasses(userId: string, origin: string): Promise<FriendPass[]> {
  return (await listFriends(userId, TOURNAMENT_ID, origin).catch(() => [])).filter(pass => pass.state !== "pending");
}

/** Marks a registration paid from PayU's own record. Safe to repeat; a 404 or 409 means the money must be refunded. */
export async function settleRegistration(id: string, userId: string, amount: number, txnid: string, mihpayid: string): Promise<void> {
  const collection = table();
  const row = await getAppwriteDocument<Row>(collection, id);
  if (!row || row.userId !== userId) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "The payment names no registration");
  const paymentRef = `payu:${txnid}:${mihpayid}`;
  if (row.status === "paid") {
    if (row.paymentRef === paymentRef || row.paymentRef?.startsWith(`${paymentRef};`)) return;
    throw new HttpError(409, "ALREADY_PAID", "This registration was already paid for");
  }
  if (row.status !== "pending") throw new HttpError(409, "REGISTRATION_CANCELLED", "This registration was cancelled");
  if (amountOf(row) !== amount) throw new HttpError(409, "AMOUNT_MISMATCH", "The payment doesn’t match the registration");
  await markPaid(row, `${paymentRef}${ticketRefTags(row.paymentRef)}`);
}

/** Nothing to pay: only a registration priced at 0 with a code is ever marked so. */
async function confirmFree(id: string): Promise<FreeRegistration> {
  const row = await getAppwriteDocument<Row>(table(), id);
  if (!row || row.status !== "pending" || !details(row).free || !couponIdOf(row.paymentRef)) throw new HttpError(409, "NOT_FREE", "This registration isn’t free. Reload the page and try again.");
  await markPaid(row, `${FREE_COUPON_REF}${ticketRefTags(row.paymentRef)}`);
  return { free: true };
}

async function markPaid(row: StoredRow, paymentRef: string): Promise<void> {
  const data = details(row);
  // The member's own seat, unless it already belongs to a different player they registered.
  const own = (await paidRegistrations()).find(item => item.holder === row.userId);
  const holder = !own || samePlayer(own.lead, data.lead) ? row.userId : passHolder(data.lead);
  await updateAppwriteDocument<Partial<Row>>(table(), row.$id, { status: "paid", paymentRef, payload: JSON.stringify({ ...data, holder }) });
  // This registration's own email says it all: the scheduler's general one for the same seat is marked as sent.
  if (holder === row.userId) await claimNotice(data.free ? "confirmed" : "paid", rsvpDocumentId(TOURNAMENT_ID, row.userId), row.userId, TOURNAMENT_ID).catch(() => undefined);
  await syncPaidSeats().catch(() => console.error("[tournament] Seats not issued yet; the scheduler tries again"));
  const send = async () => { if (await claimOnce(`tournament-email:${row.$id}`)) await sendPaidEmail(row); };
  try { after(send); } catch { void send(); }
}


/** Every paid registration, oldest first, as seats need it. */
async function paidRegistrations(): Promise<SeatedRegistration[]> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  return rows.filter(row => row.status === "paid").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(row => {
    const { lead, entries, holder } = details(row);
    return { userId: row.userId, holder: holder ?? row.userId, lead, entries, amount: amountOf(row), paymentRef: row.paymentRef ?? "" };
  });
}

/** Seats and passes for every paid player still without one. Run on each payment, when the event is created, and by the scheduler. */
export const syncPaidSeats = async () => syncTournamentSeats(await paidRegistrations());

/** What the organizer sees beside each player on the event's guest list, by seat holder. No ID photos. */
export async function registrationsByHolder(): Promise<Map<string, OrganizerRegistration>> {
  const all = await paidRegistrations();
  const found = new Map<string, OrganizerRegistration>();
  for (const [holder, { player }] of seatsFor(all)) found.set(holder, { name: player.name, phone: player.phone, dupr: player.rating, checkRating: false, ...(player.bbq ? { bbq: player.bbq } : {}), entries: [] });
  const add = (holder: string, player: Player, entry: SeatedRegistration["entries"][number], partner?: Player) => {
    const item = found.get(holder);
    if (!item) return;
    if (player.rating === null && categoryById(entry.category)?.rating) item.checkRating = true;
    item.entries.push({ category: label(entry.category), ...(partner ? { partner: partner.name } : {}) });
  };
  for (const item of all) for (const entry of item.entries) {
    add(item.holder, item.lead, entry, entry.partner);
    if (entry.partner) add(partnerHolder(entry.partner, all), entry.partner, entry, item.lead);
  }
  return found;
}

/** The organizer takes back a registration a code made free (a test, say), with its partners' seats. The spot rules and permission are the event's own. */
export async function removeFreeRegistration(operator: Pick<AuthUser, "id" | "labels">, seatNumber: number) {
  const holder = await holderBySeat(TOURNAMENT_ID, seatNumber);
  const before = await paidRegistrations();
  const removed = await removeFreeCodeTicket(operator, TOURNAMENT_ID, seatNumber);
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  for (const row of rows) if (row.status === "paid" && (details(row).holder ?? row.userId) === holder) await updateAppwriteDocument<Partial<Row>>(table(), row.$id, { status: "cancelled" });
  const left = seatsFor(before.filter(item => item.holder !== holder));
  for (const [other, seat] of seatsFor(before)) if (!seat.lead && !left.has(other)) await releaseTournamentSeat(other);
  // A partner who is still in someone else's entry keeps their seat.
  await syncPaidSeats();
  return removed;
}

/** Whether a registration already records this PayU transaction. Null when that can't be read. */
export async function registrationHasPayment(txnid: string): Promise<boolean | null> {
  try {
    return (await withTable(id => listAppwriteDocuments<Row>(id, [Query.startsWith("paymentRef", `payu:${txnid}`), Query.limit(1)]))).length > 0;
  } catch (error) {
    return error instanceof HttpError && error.code === "TOURNAMENT_NOT_CONFIGURED" ? false : null;
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
async function sendPaidEmail(row: StoredRow): Promise<void> {
  const { entries } = details(row);
  const items = entries.map(entry => `<li>${escapeHtml(label(entry.category))}${entry.partner ? ` with ${escapeHtml(entry.partner.name)}` : ""}</li>`).join("");
  const html = `<div style="font-family:Arial,sans-serif;color:#0b1b4d;max-width:560px"><h1 style="font-size:24px">You’re in for ${TOURNAMENT.name}</h1><p>${escapeHtml(row.name)}, ${amountOf(row) ? `your registration is paid: ${formatInr(row.amount)}` : "your registration is confirmed"}.</p><ul>${items}</ul><p>9–10 January 2027, ${escapeHtml(TOURNAMENT.venue)}, ${TOURNAMENT.sector}.</p><p>Every player should bring their original photo ID. Rally &amp; Roast checks DUPR ratings before play.</p><p>Check in at the desk with the QR on your .fit ID. Your partners’ check-in passes are on <a href="https://noida.fit/winter-rally">the tournament page</a>.</p><p>Registration ID: ${row.$id}</p><p>Questions? Call ${TOURNAMENT.phones.join(" or ")}.</p></div>`;
  try {
    await new Messaging(getAdminClient()).createEmail({ messageId: ID.unique(), subject: `You’re registered: ${TOURNAMENT.name}`, content: html, users: [row.userId], html: true });
  } catch (error) {
    console.error("[tournament] Confirmation email not sent; the registration stands", { cause: appwriteErrorCause(error) });
  }
}

// ---- For admins ----

export interface AdminRegistration extends Details { id: string; status: string; email: string; amount: number; paymentRef?: string; hasId: boolean;
  /** Each partner whose ID photo is stored, with what the form read off it. */
  partnerIds: { index: number; name: string; dob: string; read: RegistrationInput["idRead"] | null }[]; createdAt: string; ratingCheck: boolean }

export async function listRegistrations(): Promise<AdminRegistration[]> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  return rows.filter(row => row.status !== "cancelled").map(row => {
    const { lead, entries, guardian, idRead, partnerIdFiles = [], partnerIdReads = [] } = details(row);
    const data = { lead, entries, ...(guardian ? { guardian } : {}), ...(idRead ? { idRead } : {}) };
    const partnerIds = partnersOf(entries).map((partner, index) => ({ index, name: partner.name, dob: partner.dob, read: partnerIdReads[index] ?? null })).filter(({ index }) => partnerIdFiles[index]);
    return { ...data, id: row.$id, status: row.status, email: row.email, amount: amountOf(row), paymentRef: row.paymentRef || undefined, hasId: Boolean(row.idFile), partnerIds, createdAt: row.createdAt, ratingCheck: data.entries.some(entry => needsRatingCheck(entry, data.lead)) };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The registering player's ID photo, or with `partner` that partner's (partnersOf order). */
export async function readRegistrationId(id: string, partner?: number): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const row = await withTable(collection => getAppwriteDocument<Row>(collection, id));
  const file = !row ? undefined : partner === undefined ? row.idFile : details(row).partnerIdFiles?.[partner];
  const bytes = file ? await getS3Private(file) : null;
  const type = bytes && sniffImageType(new Uint8Array(bytes));
  return bytes && type ? { bytes, type } : null;
}

const bbqLabel = (player?: Player) => player?.bbq === "veg" ? "Veg" : player?.bbq === "non-veg" ? "Non-veg" : "";

/** One line per category entry. No ID photos. */
export function registrationsCsv(rows: AdminRegistration[]): string {
  const player = (value?: Player) => value ? [value.name, value.phone, value.dob, value.gender, value.rating === null ? "No rating" : String(value.rating)] : ["", "", "", "", ""];
  const heading = (who: string) => [`${who}`, `${who} phone`, `${who} date of birth`, `${who} gender`, `${who} DUPR (self-declared)`];
  return [
    csvLine(["Registration", "Payment", "Day", "Category", ...heading("Player"), ...heading("Partner"), "Rating check", "Player BBQ", "Partner BBQ", "Guardian", "Guardian phone", "Email", "Registration total (INR)"]),
    ...rows.flatMap(row => row.entries.map(entry => csvLine([
      row.id, row.status, String(categoryById(entry.category)?.day ?? ""), label(entry.category), ...player(row.lead), ...player(entry.partner),
      needsRatingCheck(entry, row.lead) ? "Yes" : "", bbqLabel(row.lead), bbqLabel(entry.partner), row.guardian?.name ?? "", row.guardian?.phone ?? "", row.email, String(row.amount / 100),
    ]))),
  ].join("");
}

/** Deletes every ID photo once the event is a week past. Run by the scheduler; a photo that fails is tried again next run. */
export async function purgeRegistrationIds(now = Date.now()): Promise<{ deleted: number; failed: number }> {
  const result = { deleted: 0, failed: 0 };
  if (now < Date.parse(TOURNAMENT.idsDeletedAfter)) return result;
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  for (const row of rows) {
    const data = details(row);
    const partnerFiles = (data.partnerIdFiles ?? []).filter(Boolean);
    if (!row.idFile && !partnerFiles.length) continue;
    try {
      for (const file of partnerFiles) await deleteS3PrivateStrict(file);
      if (row.idFile) await deleteS3PrivateStrict(row.idFile);
      await updateAppwriteDocument<Partial<Row>>(table(), row.$id, { idFile: "", ...(partnerFiles.length ? { payload: JSON.stringify({ ...data, partnerIdFiles: (data.partnerIdFiles ?? []).map(() => "") }) } : {}) });
      result.deleted += 1 + partnerFiles.length;
    } catch { result.failed += 1; }
  }
  return result;
}

