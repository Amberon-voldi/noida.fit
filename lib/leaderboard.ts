import "server-only";

import type { Event } from "@/types/event";
import type { Community } from "@/types/community";
import { appwriteCollections } from "@/lib/appwrite/config";
import { getAppwriteDocument, listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { getAdminServices } from "@/lib/appwrite/server";
import { publicDisplayPrefs } from "@/lib/appwrite/auth";
import { getCommunities, getEvents } from "@/lib/data";

/**
 * Monthly leaderboards from organizer-verified check-ins. Members appear only when they switched on
 * "Show me on leaderboards" (account prefs `showLeaderboard`), and only as first name + last initial.
 * Clubs are public listings, so club totals need no opt-in.
 */

const IST_OFFSET = 330 * 60_000;

export interface CheckInRow { id: string; userId: string; eventId?: string; occurredAt: string }
export interface RankedMember { userId: string; count: number; reachedAt: string }
export interface RankedClub { slug: string; count: number; reachedAt: string }

/** The current calendar month in India time: [start, end) as UTC instants, and a label like "November 2026". */
export function indiaMonth(now = new Date()): { start: Date; end: Date; label: string; key: string } {
  const local = new Date(now.getTime() + IST_OFFSET);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1) - IST_OFFSET);
  const end = new Date(Date.UTC(year, month + 1, 1) - IST_OFFSET);
  const label = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(start);
  return { start, end, label, key: `${year}-${String(month + 1).padStart(2, "0")}` };
}

/** "Riya Sharma" -> "Riya S."; one-word names stay as they are. Never more than a first name and an initial. */
export function publicName(name: string): string {
  const parts = name.normalize("NFC").replace(/[^\p{L}\p{M}\s'-]/gu, " ").split(/\s+/).filter(Boolean);
  if (!parts.length) return "Member";
  const first = parts[0].slice(0, 20);
  const initial = parts.length > 1 ? [...parts[parts.length - 1]][0]?.toUpperCase() : "";
  return initial ? `${first} ${initial}.` : first;
}

/** One credit per member per event (repaired records can repeat); records without an event count once each. */
function dedupe(rows: CheckInRow[]): CheckInRow[] {
  const byKey = new Map<string, CheckInRow>();
  for (const row of rows) {
    if (!Number.isFinite(Date.parse(row.occurredAt))) continue;
    const key = row.eventId ? `${row.userId}\n${row.eventId}` : `row\n${row.id}`;
    const existing = byKey.get(key);
    if (!existing || Date.parse(row.occurredAt) < Date.parse(existing.occurredAt)) byKey.set(key, row);
  }
  return [...byKey.values()];
}

/** Most check-ins first; a tie goes to whoever reached that total first. */
function rank<T extends { count: number; reachedAt: string }>(totals: Map<string, T>, id: (item: T) => string): T[] {
  return [...totals.values()].sort((a, b) => b.count - a.count || Date.parse(a.reachedAt) - Date.parse(b.reachedAt) || id(a).localeCompare(id(b)));
}

function tally<T extends { count: number; reachedAt: string }>(rows: CheckInRow[], keyOf: (row: CheckInRow) => string | undefined, make: (key: string) => T) {
  const totals = new Map<string, T>();
  for (const row of [...rows].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))) {
    const key = keyOf(row);
    if (!key) continue;
    const entry = totals.get(key) ?? make(key);
    entry.count += 1;
    entry.reachedAt = row.occurredAt;
    totals.set(key, entry);
  }
  return totals;
}

/** All members ranked, before any opt-in filter: the order to look opt-ins up in. */
export function rankAllMembers(rows: CheckInRow[]): RankedMember[] {
  return rank(tally(dedupe(rows), row => row.userId.startsWith("guest.") ? undefined : row.userId, userId => ({ userId, count: 0, reachedAt: "" })), item => item.userId);
}

/** Members who opted in, ranked. Anyone not in `optedIn` is left out entirely and takes no place. */
export function rankMembers(rows: CheckInRow[], optedIn: (userId: string) => boolean, limit = 10): RankedMember[] {
  return rankAllMembers(rows).filter(item => optedIn(item.userId)).slice(0, limit);
}

/** Clubs by verified check-ins at their published, non-demo events. */
export function rankClubs(rows: CheckInRow[], events: Pick<Event, "id" | "communitySlug" | "demo">[], limit = 10): RankedClub[] {
  const clubOf = new Map(events.filter(event => !event.demo && event.communitySlug).map(event => [event.id, event.communitySlug]));
  return rank(tally(dedupe(rows), row => row.eventId ? clubOf.get(row.eventId) : undefined, slug => ({ slug, count: 0, reachedAt: "" })), item => item.slug).slice(0, limit);
}

// ---- Server reads, cached per instance: these are list scans. --------------------------------------

const ROWS_TTL_MS = 2 * 60_000;
const MEMBER_TTL_MS = 5 * 60_000;
/** Opt-ins are looked up for at most this many top candidates per board. */
const MAX_LOOKUPS = 60;

let monthRows: { key: string; expires: number; rows: CheckInRow[] } | null = null;
interface PublicMember { optedIn: boolean; name: string }
const members = new Map<string, { expires: number; value: PublicMember }>();

/** A member changed their display choices: forget what this instance remembers about them. */
export function forgetLeaderboardMember(userId: string): void {
  members.delete(userId);
}

async function verifiedRowsThisMonth(now: Date): Promise<CheckInRow[]> {
  const month = indiaMonth(now);
  if (monthRows && monthRows.key === month.key && monthRows.expires > Date.now()) return monthRows.rows;
  const documents = await listAppwriteDocuments<{ userId: string; eventId?: string; occurredAt: string; status: string }>(appwriteCollections.participations, [
    Query.equal("status", "verified"),
    Query.greaterThanEqual("occurredAt", month.start.toISOString()),
    Query.lessThan("occurredAt", month.end.toISOString()),
    Query.select(["userId", "eventId", "occurredAt", "status"]),
  ]);
  const rows = documents.map(document => ({ id: document.$id, userId: document.userId, ...(document.eventId ? { eventId: document.eventId } : {}), occurredAt: document.occurredAt }));
  monthRows = { key: month.key, expires: Date.now() + ROWS_TTL_MS, rows };
  return rows;
}

async function publicMember(userId: string): Promise<PublicMember> {
  const hit = members.get(userId);
  if (hit && hit.expires > Date.now()) return hit.value;
  let value: PublicMember = { optedIn: false, name: "" };
  try {
    const user = await getAdminServices().users.get({ userId });
    if (user.status && publicDisplayPrefs(user.prefs).showLeaderboard) {
      // The display name they keep in settings; never the username, which would identify them fully.
      const profile = await getAppwriteDocument<{ displayName?: string }>(appwriteCollections.profiles, userId);
      value = { optedIn: true, name: publicName(profile?.displayName || user.name || "") };
    }
  } catch (error) {
    // A deleted account simply isn't listed; anything else is a real failure.
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 404)) throw error;
  }
  members.set(userId, { expires: Date.now() + MEMBER_TTL_MS, value });
  return value;
}

export interface MemberEntry { rank: number; name: string; count: number }
export interface ClubEntry { rank: number; slug: string; name: string; count: number }

async function topMembers(rows: CheckInRow[], limit: number): Promise<MemberEntry[]> {
  const candidates = rankAllMembers(rows).slice(0, MAX_LOOKUPS);
  const found = new Map<string, PublicMember>();
  for (let index = 0; index < candidates.length && [...found.values()].filter(item => item.optedIn).length < limit; index += 10) {
    const batch = candidates.slice(index, index + 10);
    const looked = await Promise.all(batch.map(item => publicMember(item.userId)));
    batch.forEach((item, position) => found.set(item.userId, looked[position]));
  }
  return rankMembers(rows, userId => found.get(userId)?.optedIn === true, limit).map((item, index) => {
    const member = found.get(item.userId)!;
    return { rank: index + 1, name: member.name, count: item.count };
  });
}

export interface Leaderboard { month: string; members: MemberEntry[]; clubs: ClubEntry[] }

/** This month's site-wide boards. */
export async function getMonthlyLeaderboard(limit = 10, now = new Date()): Promise<Leaderboard> {
  const [rows, events, communities] = await Promise.all([verifiedRowsThisMonth(now), getEvents(), getCommunities()]);
  const clubs = new Map(communities.filter(community => !community.demo).map(community => [community.slug, community]));
  const clubRanks = rankClubs(rows, events, communities.length).filter(item => clubs.has(item.slug)).slice(0, limit);
  return {
    month: indiaMonth(now).label,
    members: await topMembers(rows, limit),
    clubs: clubRanks.map((item, index) => ({ rank: index + 1, slug: item.slug, name: (clubs.get(item.slug) as Community).name, count: item.count })),
  };
}

/** This month's opted-in members at one club's events. */
export async function getClubTopMembers(clubSlug: string, limit = 5, now = new Date()): Promise<{ month: string; members: MemberEntry[] }> {
  const [rows, events] = await Promise.all([verifiedRowsThisMonth(now), getEvents()]);
  const clubEvents = new Set(events.filter(event => event.communitySlug === clubSlug).map(event => event.id));
  return { month: indiaMonth(now).label, members: await topMembers(rows.filter(row => row.eventId && clubEvents.has(row.eventId)), limit) };
}
