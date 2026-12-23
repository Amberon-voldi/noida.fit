import "server-only";

import { randomBytes } from "node:crypto";
import { z } from "@/lib/zod";
import { createAppwriteDocument, deleteAppwriteDocument, getAppwriteDocument, listAppwriteDocuments, Query, type AppwriteDocument } from "@/lib/appwrite/database";
import { HttpError } from "@/lib/http";
import { normalizeIndianMobile } from "@/lib/phone";
import { getGuestPass, guestHolderId, guestPassIdSchema, isGuestPassesConfigured, withGuestTable, type GuestPassState, type GuestRow } from "@/lib/services/gifts";
import { cancelRsvp, claimFriendSeat, documentIdSchema, friendSeatsOf, getUserRsvp, holdFriendSeat, releaseFriendHolds } from "@/lib/services/participation";

/**
 * Friends a member brings to a session they booked. Each friend gets a guest pass (/pass/<id>, the same pass
 * a gift guest gets: their own QR for the check-in desk) and a seat held under a guest holder ID, one per
 * mobile number per session. At a free session they're added straight away; at a paid one they're paid for
 * with the member's own ticket, in the same checkout.
 */
export const MAX_FRIENDS = 5;

export const friendSchema = z.object({
  name: z.string().max(200),
  phone: z.string().trim().max(20),
}).strict();
export const friendsSchema = z.array(friendSchema).max(MAX_FRIENDS);
export const addFriendSchema = friendSchema.extend({ eventId: documentIdSchema }).strict();
export const removeFriendSchema = z.object({ eventId: documentIdSchema, passId: z.string().max(64) }).strict();

/** The guest pass rows of a member's friends carry this in linkId (36 characters at most). */
export const buddyLink = (userId: string) => `buddy:${userId}`.slice(0, 36);

/** A friend's name as one line of plain text. */
function friendName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
}

export interface FriendPass {
  id: string;
  name: string;
  /** Last four digits only. */
  phoneEnd: string;
  seatNumber?: number;
  /** "pending": held while the member pays, not a ticket yet. */
  state: GuestPassState | "pending";
  url: string;
}

/** Normalizes the friends a member typed, refusing bad numbers, repeats and the member's own number. */
export function cleanFriends(input: z.infer<typeof friendsSchema>, ownPhone?: string | null): Array<{ name: string; phone: string }> {
  const seen = new Set<string>();
  return input.map((friend, index) => {
    const name = friendName(friend.name);
    const phone = normalizeIndianMobile(friend.phone);
    if (name.length < 2) throw new HttpError(400, "FRIEND_NAME_REQUIRED", `Enter friend ${index + 1}’s name`);
    if (!phone) throw new HttpError(400, "FRIEND_PHONE_INVALID", `Enter friend ${index + 1}’s 10-digit Indian mobile number`);
    if (seen.has(phone) || (ownPhone && phone === normalizeIndianMobile(ownPhone))) throw new HttpError(400, "FRIEND_PHONE_REPEATED", "Each friend needs their own mobile number");
    seen.add(phone);
    return { name, phone };
  });
}

function assertGuestPasses(): void {
  if (!isGuestPassesConfigured()) throw new HttpError(503, "FRIENDS_NOT_CONFIGURED", "Bringing friends isn’t switched on yet.");
}

async function friendRows(userId: string, eventId: string): Promise<AppwriteDocument<GuestRow>[]> {
  const rows = await withGuestTable(table => listAppwriteDocuments<GuestRow>(table, [Query.equal("eventId", eventId), Query.limit(500)]));
  return rows.filter(row => row.linkId === buddyLink(userId));
}

/** The pass row for a friend at a session, made when missing (named afresh when the member retypes it). */
async function ensurePass(userId: string, eventId: string, friend: { name: string; phone: string }, existing: AppwriteDocument<GuestRow>[]): Promise<string> {
  const mine = existing.find(row => row.phone === friend.phone);
  if (mine) return mine.$id;
  const passId = `p${randomBytes(18).toString("base64url")}`;
  await withGuestTable(table => createAppwriteDocument<GuestRow>(table, { eventId, linkId: buddyLink(userId), name: friend.name, phone: friend.phone, createdAt: new Date().toISOString() }, passId));
  return passId;
}

/** The friends a member is bringing to a session, with each pass's state. */
export async function listFriends(userId: string, eventId: string, origin: string): Promise<FriendPass[]> {
  documentIdSchema.parse(eventId);
  if (!isGuestPassesConfigured()) return [];
  const [rows, seats] = await Promise.all([friendRows(userId, eventId), friendSeatsOf(eventId, userId)]);
  const passes = await Promise.all(rows.map(async row => {
    const seat = seats.find(item => item.userId === guestHolderId(eventId, row.phone));
    if (!seat) return null;
    const view = seat.status === "confirmed" ? await getGuestPass(row.$id) : null;
    return {
      id: row.$id, name: row.name, phoneEnd: row.phone.slice(-4),
      ...(seat.status === "confirmed" ? { seatNumber: seat.seatNumber } : {}),
      state: seat.status === "confirmed" ? (view?.state ?? "valid") : "pending",
      url: `${origin}/pass/${row.$id}`,
    } satisfies FriendPass;
  }));
  return passes.filter((pass): pass is FriendPass => pass !== null).sort((a, b) => (a.seatNumber ?? 1e9) - (b.seatNumber ?? 1e9));
}

/** Adds a friend to a free session the member is going to: their seat is confirmed at once. */
export async function addFreeFriend(userId: string, input: z.infer<typeof addFriendSchema>, ownPhone: string | null, origin: string): Promise<FriendPass[]> {
  assertGuestPasses();
  const own = await getUserRsvp(input.eventId, userId);
  if (own?.status !== "confirmed") throw new HttpError(409, "RSVP_REQUIRED", "RSVP yourself first, then add your friends.");
  const [friend] = cleanFriends([{ name: input.name, phone: input.phone }], ownPhone);
  const rows = await friendRows(userId, input.eventId);
  const seats = await friendSeatsOf(input.eventId, userId);
  if (!rows.some(row => row.phone === friend.phone) && seats.length >= MAX_FRIENDS) throw new HttpError(409, "FRIEND_LIMIT", `You can bring up to ${MAX_FRIENDS} friends.`);
  const holder = guestHolderId(input.eventId, friend.phone);
  const passId = await ensurePass(userId, input.eventId, friend, rows);
  try {
    const { rsvp, fresh } = await claimFriendSeat(holder, input.eventId, userId);
    if (!fresh && !seats.some(seat => seat.userId === rsvp.userId)) throw new HttpError(409, "FRIEND_ALREADY_GOING", "That number already has a spot at this session.");
  } catch (error) {
    if (!rows.some(row => row.$id === passId)) await withGuestTable(table => deleteAppwriteDocument(table, passId)).catch(() => {});
    throw error;
  }
  return listFriends(userId, input.eventId, origin);
}

/** Takes a friend off a free session: their seat goes back. A paid friend's ticket is refunded through the organizer. */
export async function removeFriend(userId: string, input: z.infer<typeof removeFriendSchema>, origin: string): Promise<FriendPass[]> {
  assertGuestPasses();
  if (!guestPassIdSchema.safeParse(input.passId).success) throw new HttpError(404, "FRIEND_NOT_FOUND", "That friend isn’t on your booking");
  const row = await withGuestTable(table => getAppwriteDocument<GuestRow>(table, input.passId));
  if (!row || row.eventId !== input.eventId || row.linkId !== buddyLink(userId)) throw new HttpError(404, "FRIEND_NOT_FOUND", "That friend isn’t on your booking");
  await cancelRsvp(guestHolderId(row.eventId, row.phone), row.eventId);
  await withGuestTable(table => deleteAppwriteDocument(table, row.$id)).catch(() => {});
  return listFriends(userId, input.eventId, origin);
}

/**
 * At checkout for a paid session: holds a seat for each friend the member is paying for, tagged with this
 * payment, and gives back holds from an earlier checkout that aren't in this one. Returns the friends' total (paise).
 */
export async function holdFriendsForPayment(userId: string, eventId: string, friends: Array<{ name: string; phone: string }>, txnid: string, tierId?: string): Promise<number> {
  const holders = friends.map(friend => guestHolderId(eventId, friend.phone));
  await releaseFriendHolds(eventId, userId, holders);
  if (!friends.length) return 0;
  assertGuestPasses();
  const rows = await friendRows(userId, eventId);
  let total = 0;
  for (const friend of friends) {
    await ensurePass(userId, eventId, friend, rows);
    const seat = await holdFriendSeat(guestHolderId(eventId, friend.phone), eventId, userId, txnid, tierId);
    total += seat.amount ?? 0;
  }
  return total;
}
