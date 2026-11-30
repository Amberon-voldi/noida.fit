import "server-only";

import { Query } from "node-appwrite";
import { appwriteCollections as collections } from "@/lib/appwrite/config";
import { listAppwriteDocuments } from "@/lib/appwrite/database";
import { getAdminServices } from "@/lib/appwrite/server";
import { getCommunityBySlug } from "@/lib/data";
import { ticketHoldEndsAt } from "@/lib/pricing";
import { isGuestHolder } from "@/lib/services/participation";
import type { Event } from "@/types/event";

/**
 * The social proof on an event page: how many are going, spots left, bookings today, how many follow the host
 * club, and the faces of members who chose to be shown (account setting "showGoing": first name and last
 * initial only, never anyone else). After the event: how many were checked in. Cached per event for a minute,
 * so a busy page doesn't re-read the guest list on every view.
 */

export interface GoingFace { name: string; initial: string; hue: number }
export interface GoingSnapshot {
  going: number;
  capacity?: number;
  /** Capacity minus confirmed spots and seats held for people paying right now. */
  spotsLeft?: number;
  /** Confirmed today (IST). */
  bookedToday: number;
  /** Going members who follow the host club. */
  fromClub: number;
  /** Members who opted in to being shown, newest first. */
  faces: GoingFace[];
  checkedIn: number;
}

const TTL_MS = 60_000;
const FACE_LOOKUPS = 24;
const cache = new Map<string, { at: number; value: Promise<GoingSnapshot> }>();

const istDay = (time: number) => new Date(time + 330 * 60_000).toISOString().slice(0, 10);
const hueOf = (value: string) => [...value].reduce((sum, character) => (sum * 31 + character.charCodeAt(0)) % 360, 7);

/** "Asha K." from "Asha Kumar"; null for a name that can't be shown as a person's. */
export function shortName(name: string | undefined): string | null {
  const parts = (name ?? "").normalize("NFKC").replace(/[^\p{L}\p{M} '.-]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length || parts[0].length < 2) return null;
  const first = parts[0].slice(0, 16);
  const first0 = first[0].toUpperCase() + first.slice(1);
  return parts.length > 1 ? `${first0} ${parts[parts.length - 1][0].toUpperCase()}.` : first0;
}

interface Row { userId: string; status: string; createdAt?: string; amount?: number; paymentStatus?: string }

/** Shared by every request for the same event within a minute, including ones arriving while it's being read. */
export function getGoingSnapshot(event: Pick<Event, "id" | "communitySlug" | "capacity">, options: { ended?: boolean } = {}): Promise<GoingSnapshot> {
  const key = `${event.id}:${options.ended ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = readSnapshot(event, options.ended === true);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return value;
}

async function readSnapshot(event: Pick<Event, "id" | "communitySlug" | "capacity">, ended: boolean): Promise<GoingSnapshot> {
  const [rows, checkins, community] = await Promise.all([
    listAppwriteDocuments<Row>(collections.rsvps, [Query.equal("eventId", event.id), Query.select(["userId", "status", "createdAt", "amount", "paymentStatus"])]),
    listAppwriteDocuments<{ userId: string }>(collections.checkins, [Query.equal("eventId", event.id), Query.select(["userId"])]),
    ended ? Promise.resolve(undefined) : getCommunityBySlug(event.communitySlug).catch(() => undefined),
  ]);
  const now = Date.now();
  const confirmed = rows.filter(row => row.status === "confirmed");
  const held = rows.filter(row => row.status === "pending" && ticketHoldEndsAt(String(row.createdAt)) > now).length;
  const today = istDay(now);
  const members = confirmed.filter(row => !isGuestHolder(row.userId)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  let fromClub = 0;
  if (community && members.length) {
    const follows = await listAppwriteDocuments<{ userId: string; status: string }>(collections.memberships, [Query.equal("communityId", community.id), Query.select(["userId", "status"])]).catch(() => []);
    const followers = new Set(follows.filter(row => row.status === "active").map(row => row.userId));
    fromClub = members.filter(row => followers.has(row.userId)).length;
  }

  // Only active members who turned on "Show me on events I'm going to", by the display name they set; the rest are
  // counted, never named. Nothing to show after the event.
  const faces: GoingFace[] = [];
  if (!ended) {
    const recent = members.slice(0, FACE_LOOKUPS);
    const { users } = getAdminServices();
    const [looked, profiles] = await Promise.all([
      Promise.all(recent.map(row => users.get({ userId: row.userId }).catch(() => null))),
      recent.length ? listAppwriteDocuments<{ displayName?: string }>(collections.profiles, [Query.equal("$id", recent.map(row => row.userId)), Query.select(["displayName"])]).catch(() => []) : Promise.resolve([]),
    ]);
    const displayNames = new Map(profiles.map(profile => [profile.$id, profile.displayName]));
    for (const user of looked) {
      const prefs = (user?.prefs ?? {}) as Record<string, unknown>;
      if (!user || !user.status || prefs.showGoing !== true) continue;
      const name = shortName(displayNames.get(user.$id) || user.name);
      if (name) faces.push({ name, initial: name[0], hue: hueOf(user.$id) });
    }
  }

  return {
    going: confirmed.length,
    ...(typeof event.capacity === "number" ? { capacity: event.capacity, spotsLeft: Math.max(0, event.capacity - confirmed.length - held) } : {}),
    bookedToday: confirmed.filter(row => istDay(Date.parse(String(row.createdAt))) === today).length,
    fromClub,
    faces,
    checkedIn: new Set(checkins.map(row => row.userId)).size,
  };
}
