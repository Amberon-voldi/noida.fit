import "server-only";

import { randomBytes } from "node:crypto";
import { ID, Messaging } from "node-appwrite";
import { after } from "next/server";
import { z } from "@/lib/zod";
import type { AuthUser } from "@/lib/auth";
import { configuredId } from "@/lib/appwrite/config";
import { createAppwriteDocument, getAppwriteDocument, listAppwriteDocuments, Query, updateAppwriteDocument, type AppwriteDocument } from "@/lib/appwrite/database";
import { appwriteErrorCause } from "@/lib/appwrite/errors";
import { getAdminClient } from "@/lib/appwrite/server";
import { csvLine } from "@/lib/guest-csv";
import { HttpError } from "@/lib/http";
import { sniffImageType } from "@/lib/media";
import { deleteS3PrivateStrict, getS3Private, isS3Media, putS3Private } from "@/lib/media-s3";
import { claimOnce } from "@/lib/metrics";
import { assertPayableEmail, assertPayuConfigured, isPayuConfigured, newTxnId, payuCheckoutForm, type PayuCheckoutForm } from "@/lib/payments/payu";
import { normalizeIndianMobile } from "@/lib/phone";
import { formatInr } from "@/lib/pricing";
import { categoryById, ENTRY_FEES, entryProblem, needsGuardian, needsRatingCheck, quote, registrationState, TOURNAMENT, TOURNAMENT_ID, type EntryFees, type MyRegistration, type Player, type RegistrationInput } from "./winter-rally";

/** Amplify refuses request bodies over about 4.5 MB; the page shrinks photos well below this. */
export const ID_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
const RETURN_PATH = "/api/payments/payu/return";
/** PayU carries this as udf1, where an event's ID goes for tickets. */
export const registrationIdSchema = z.string().regex(/^wr2_[a-f0-9]{24}$/);
export const isRegistrationId = (value: unknown): value is string => registrationIdSchema.safeParse(value).success;

type Details = Pick<RegistrationInput, "lead" | "entries" | "guardian">;
interface Row { tournament: string; userId: string; status: string; name: string; phone: string; email: string; amount: number; paymentRef?: string; idFile?: string; payload: string; createdAt: string }
type StoredRow = AppwriteDocument<Row>;
type Member = Pick<AuthUser, "id" | "name" | "email">;

const NOT_READY = () => new HttpError(503, "TOURNAMENT_NOT_CONFIGURED", "Online registration isn’t open yet");
function table(): string {
  const id = configuredId(process.env.NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID);
  if (!id) throw NOT_READY();
  return id;
}
/** Appwrite reports a table the setup hasn't created yet as collection_not_found. */
async function withTable<T>(run: (id: string) => Promise<T>): Promise<T> {
  try { return await run(table()); } catch (error) {
    if (typeof error === "object" && error !== null && "type" in error && error.type === "collection_not_found") throw NOT_READY();
    throw error;
  }
}

/** Fees are set, it isn't past closing, and the table, photo storage and PayU are all there. */
export async function isRegistrationReady(): Promise<boolean> {
  if (registrationState() !== "open" || !isS3Media() || !isPayuConfigured()) return false;
  return withTable(id => listAppwriteDocuments(id, [Query.limit(1)])).then(() => true, () => false);
}

function normalizePlayer(player: Player): Player {
  const phone = normalizeIndianMobile(player.phone);
  if (!phone) throw new HttpError(400, "PHONE_INVALID", `Enter a 10-digit Indian mobile number for ${player.name}`);
  return { ...player, phone };
}

/** Rechecks every rule on the server and normalizes phone numbers. */
export function checkRegistration(input: RegistrationInput, fees: EntryFees = ENTRY_FEES): Details & { amount: number } {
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
  let guardian: Details["guardian"];
  if (needsGuardian(lead, entries)) {
    const phone = input.guardian && normalizeIndianMobile(input.guardian.phone);
    if (!input.guardian || !phone) throw new HttpError(400, "GUARDIAN_REQUIRED", "A parent or guardian’s name and mobile number are needed for players under 18");
    guardian = { name: input.guardian.name, phone };
  }
  const price = quote(entries, fees);
  if (!price) throw NOT_READY();
  if (price.total !== input.amount) throw new HttpError(409, "PRICE_CHANGED", `The total is ${formatInr(price.total)}. Reload the page and check it before paying.`);
  return { lead, entries, ...(guardian ? { guardian } : {}), amount: price.total };
}

async function readIdPhoto(file: unknown): Promise<{ bytes: Uint8Array; type: string }> {
  if (!(file instanceof Blob) || file.size === 0) throw new HttpError(400, "ID_REQUIRED", "Add a photo of your ID");
  if (file.size > ID_PHOTO_MAX_BYTES) throw new HttpError(413, "MEDIA_TOO_LARGE", "The ID photo must be 4 MB or smaller");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") throw new HttpError(400, "ID_TYPE", "The ID must be a JPEG, PNG or WebP photo");
  return { bytes, type };
}

function checkoutFor(id: string, user: Member, amount: number, phone: string, origin: string): PayuCheckoutForm {
  return payuCheckoutForm({ txnid: newTxnId(), amount, productinfo: `${TOURNAMENT.name} registration`, firstname: user.name, email: user.email, phone, returnUrl: `${origin}${RETURN_PATH}`, eventId: id, userId: user.id });
}

function assertOpen(fees: EntryFees): void {
  const state = registrationState(Date.now(), fees);
  if (state === "closed") throw new HttpError(409, "REGISTRATION_CLOSED", "Online registration has closed");
  if (state === "soon") throw NOT_READY();
}

/** Saves the registration (unpaid) with its ID photo, and returns PayU's signed form. Only PayU's record marks it paid. */
export async function startRegistration(user: Member, input: RegistrationInput, idPhoto: unknown, origin: string, fees: EntryFees = ENTRY_FEES): Promise<PayuCheckoutForm> {
  assertOpen(fees);
  assertPayuConfigured();
  assertPayableEmail(user.email);
  if (!isS3Media()) throw NOT_READY();
  const { amount, ...details } = checkRegistration(input, fees);
  const photo = await readIdPhoto(idPhoto);
  const collection = table();
  const id = `wr2_${randomBytes(12).toString("hex")}`;
  const idFile = `tournament-ids/${id}`;
  // The row goes first and names the photo, so no ID photo can ever be stored without a row the cleanup job will find.
  await withTable(() => createAppwriteDocument<Row>(collection, {
    tournament: TOURNAMENT_ID, userId: user.id, status: "pending", name: details.lead.name, phone: details.lead.phone, email: user.email,
    amount, idFile, payload: JSON.stringify(details), createdAt: new Date().toISOString(),
  } as Row, id));
  await putS3Private(idFile, photo.bytes, photo.type);
  return checkoutFor(id, user, amount, details.lead.phone, origin);
}

/** Pays for a registration the member saved but didn't finish paying for. */
export async function resumePayment(user: Member, id: string, origin: string, fees: EntryFees = ENTRY_FEES): Promise<PayuCheckoutForm> {
  assertOpen(fees);
  assertPayableEmail(user.email);
  const row = await withTable(collection => getAppwriteDocument<Row>(collection, id));
  if (!row || row.userId !== user.id) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found");
  if (row.status === "paid") throw new HttpError(409, "ALREADY_PAID", "This registration is already paid for");
  // The ID photo may have failed to save after the row did: such a registration can't be paid for.
  if (!row.idFile || !await getS3Private(row.idFile)) throw new HttpError(409, "ID_REQUIRED", "The ID photo didn’t save. Please register again.");
  return checkoutFor(id, user, row.amount, row.phone, origin);
}

const details = (row: Row) => JSON.parse(row.payload) as Details;
const label = (id: string) => { const category = categoryById(id); return category ? `${category.group} ${category.name}` : id; };

export async function myRegistrations(userId: string): Promise<MyRegistration[]> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("userId", userId)])).catch(() => []);
  return rows.filter(row => row.tournament === TOURNAMENT_ID).map(row => ({ id: row.$id, name: row.name, status: row.status === "paid" ? "paid" as const : "pending" as const, amount: row.amount, categories: details(row).entries.map(entry => label(entry.category)) }));
}

/** Marks a registration paid from PayU's own record. Safe to repeat; a 404 or 409 means the money must be refunded. */
export async function settleRegistration(id: string, userId: string, amount: number, txnid: string, mihpayid: string): Promise<void> {
  const collection = table();
  const row = await getAppwriteDocument<Row>(collection, id);
  if (!row || row.userId !== userId) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "The payment names no registration");
  const paymentRef = `payu:${txnid}:${mihpayid}`;
  if (row.status === "paid") {
    if (row.paymentRef === paymentRef) return;
    throw new HttpError(409, "ALREADY_PAID", "This registration was already paid for");
  }
  if (row.amount !== amount) throw new HttpError(409, "AMOUNT_MISMATCH", "The payment doesn’t match the registration");
  await updateAppwriteDocument<Partial<Row>>(collection, id, { status: "paid", paymentRef });
  const send = async () => { if (await claimOnce(`tournament-email:${id}`)) await sendPaidEmail(row); };
  try { after(send); } catch { void send(); }
}

/** Whether a registration already records this PayU transaction. Null when that can't be read. */
export async function registrationHasPayment(txnid: string): Promise<boolean | null> {
  if (!configuredId(process.env.NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID)) return false;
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
  const html = `<div style="font-family:Arial,sans-serif;color:#0b1b4d;max-width:560px"><h1 style="font-size:24px">You’re in for ${TOURNAMENT.name}</h1><p>${escapeHtml(row.name)}, your registration is paid: ${formatInr(row.amount)}.</p><ul>${items}</ul><p>9–10 January 2027, ${escapeHtml(TOURNAMENT.venue)}, ${TOURNAMENT.sector}.</p><p>Every player should bring their original photo ID. Rally &amp; Roast checks DUPR ratings before play.</p><p>Registration ID: ${row.$id}</p><p>Questions? Call ${TOURNAMENT.phones.join(" or ")}.</p></div>`;
  try {
    await new Messaging(getAdminClient()).createEmail({ messageId: ID.unique(), subject: `You’re registered: ${TOURNAMENT.name}`, content: html, users: [row.userId], html: true });
  } catch (error) {
    console.error("[tournament] Confirmation email not sent; the registration stands", { cause: appwriteErrorCause(error) });
  }
}

// ---- For admins ----

export interface AdminRegistration extends Details { id: string; status: string; email: string; amount: number; paymentRef?: string; hasId: boolean; createdAt: string; ratingCheck: boolean }

export async function listRegistrations(): Promise<AdminRegistration[]> {
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  return rows.map(row => {
    const data = details(row);
    return { ...data, id: row.$id, status: row.status, email: row.email, amount: row.amount, paymentRef: row.paymentRef || undefined, hasId: Boolean(row.idFile), createdAt: row.createdAt, ratingCheck: data.entries.some(entry => needsRatingCheck(entry, data.lead)) };
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readRegistrationId(id: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const row = await withTable(collection => getAppwriteDocument<Row>(collection, id));
  const bytes = row?.idFile ? await getS3Private(row.idFile) : null;
  const type = bytes && sniffImageType(new Uint8Array(bytes));
  return bytes && type ? { bytes, type } : null;
}

/** One line per category entry. No ID photos. */
export function registrationsCsv(rows: AdminRegistration[]): string {
  const player = (value?: Player) => value ? [value.name, value.phone, value.dob, value.gender, value.rating === null ? "No rating" : String(value.rating)] : ["", "", "", "", ""];
  const heading = (who: string) => [`${who}`, `${who} phone`, `${who} date of birth`, `${who} gender`, `${who} DUPR (self-declared)`];
  return [
    csvLine(["Registration", "Payment", "Day", "Category", ...heading("Player"), ...heading("Partner"), "Rating check", "BBQ veg", "BBQ non-veg", "Guardian", "Guardian phone", "Email", "Registration total (INR)"]),
    ...rows.flatMap(row => row.entries.map(entry => csvLine([
      row.id, row.status, String(categoryById(entry.category)?.day ?? ""), label(entry.category), ...player(row.lead), ...player(entry.partner),
      needsRatingCheck(entry, row.lead) ? "Yes" : "", String(entry.bbqVeg), String(entry.bbqNonVeg), row.guardian?.name ?? "", row.guardian?.phone ?? "", row.email, String(row.amount / 100),
    ]))),
  ].join("");
}

/** Deletes every ID photo once the event is a week past. Run by the scheduler; a photo that fails is tried again next run. */
export async function purgeRegistrationIds(now = Date.now()): Promise<{ deleted: number; failed: number }> {
  const result = { deleted: 0, failed: 0 };
  if (now < Date.parse(TOURNAMENT.idsDeletedAfter) || !configuredId(process.env.NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID)) return result;
  const rows = await withTable(id => listAppwriteDocuments<Row>(id, [Query.equal("tournament", TOURNAMENT_ID)]));
  for (const row of rows) {
    if (!row.idFile) continue;
    try {
      await deleteS3PrivateStrict(row.idFile);
      await updateAppwriteDocument<Partial<Row>>(table(), row.$id, { idFile: "" });
      result.deleted += 1;
    } catch { result.failed += 1; }
  }
  return result;
}

