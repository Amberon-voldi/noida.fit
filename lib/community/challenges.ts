import "server-only";

import { z } from "@/lib/zod";
import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query as AppwriteQuery } from "@/lib/appwrite/database";
import { getCommunities, getCommunityBySlug, getEvents } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { isGuestHolder } from "@/lib/services/participation";
import { clubOrganizerIds } from "@/lib/services/organizers";
import { isAdmin, MINUTE, paginate, parseInput, sortBy, validation, type Page, type Viewer } from "@/lib/community/api";
import { activitiesForEvents } from "@/lib/community/activities";
import { isTableConfigured, requireFeature } from "@/lib/community/config";
import { SPORTS, type Sport } from "@/lib/community/geo";
import { notify } from "@/lib/community/notify";
import { canSeePerson, loadGraph, personRef, profilesByIds, type Graph, type PersonRef, type ProfileRow } from "@/lib/community/people";
import { isMinor, readSettingsMany } from "@/lib/community/settings";
import { deleteRow, getRow, keyId, listRows, putRow, Query, updateRow, type Doc } from "@/lib/community/store";

/** distance: metres; sessions: check-ins; steps: phone-counted steps on linked runs and walks. */
export type ChallengeMetric = "distance" | "sessions" | "steps";
type ClubRef = { slug: string; name: string; crestUrl?: string };
export interface Challenge {
  id: string; club: ClubRef; month: string; title: string; metric: ChallengeMetric; target: number; sports?: Sport[];
  progress: number; percent: number; contributorsCount: number; completedAt?: string;
  mine?: { progress: number; rank?: number };
  startsAt: string; endsAt: string;
}
export interface Contribution { person: PersonRef; progress: number; rank: number; lastAt: string }

export interface ChallengeRow {
  communitySlug: string; month: string; title: string; metric: ChallengeMetric; target: number;
  /** JSON array of sports, or "" for all. */
  sports: string;
  createdBy: string; createdAt: string; updatedAt: string;
  /** When challenge_completed went out, so it goes once. */
  notifiedAt?: string | null;
}
type ChallengeDoc = Doc<ChallengeRow>;

export const challengeId = (slug: string, month: string) => keyId("ch_", slug, month);
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The IST month now ("2026-12") and its bounds (endsAt is the first instant of the next month). */
export const istMonth = (ms = Date.now()) => new Date(ms + 330 * MINUTE).toISOString().slice(0, 7);
export function monthBounds(month: string): { startsAt: string; endsAt: string } {
  const [year, mon] = month.split("-").map(Number);
  const next = mon === 12 ? `${year + 1}-01` : `${year}-${String(mon + 1).padStart(2, "0")}`;
  return { startsAt: new Date(`${month}-01T00:00:00+05:30`).toISOString(), endsAt: new Date(`${next}-01T00:00:00+05:30`).toISOString() };
}

// ---- Progress ----

interface Unit { userId: string; amount: number; at: string; listed: boolean }
interface Tally { units: Unit[]; progress: number; completedAt?: string; perMember: Map<string, { progress: number; lastAt: string; listed: boolean }> }

const cache = new Map<string, { at: number; key: string; tally: Tally }>();
/** Progress may be up to 5 minutes stale. */
const CACHE_MS = 5 * MINUTE;
export const clearChallengeCache = () => cache.clear();

interface CheckInRow { eventId: string; userId: string; timestamp: string }

/**
 * What counts (docs § 5): organizer check-ins at the club's events, or the longest linked activity per member and
 * event (for steps, the one with the most steps; activities without a step count add nothing).
 */
async function tally(row: ChallengeDoc, now = Date.now()): Promise<Tally> {
  const key = `${row.metric}:${row.target}:${row.sports}:${row.updatedAt}`;
  const hit = cache.get(row.$id);
  if (hit && hit.key === key && now - hit.at < CACHE_MS) return hit.tally;
  const { startsAt, endsAt } = monthBounds(row.month);
  const eventIds = (await getEvents()).filter(event => event.communitySlug === row.communitySlug).map(event => event.id);
  const checkins: CheckInRow[] = [];
  for (let i = 0; i < eventIds.length; i += 100) {
    checkins.push(...await listAppwriteDocuments<CheckInRow>(appwriteCollections.checkins, [AppwriteQuery.equal("eventId", eventIds.slice(i, i + 100))]));
  }
  const inMonth = (at: string) => at >= startsAt && at < endsAt;
  const units: Unit[] = [];
  if (row.metric === "sessions") {
    for (const checkin of checkins) if (inMonth(checkin.timestamp)) units.push({ userId: checkin.userId, amount: 1, at: checkin.timestamp, listed: !isGuestHolder(checkin.userId) });
  } else {
    const sports = row.sports ? JSON.parse(row.sports) as Sport[] : null;
    const present = new Set(checkins.map(checkin => `${checkin.eventId}:${checkin.userId}`));
    const amountOf = (activity: { distanceM: number; steps?: number | null }) => row.metric === "steps" ? activity.steps ?? 0 : activity.distanceM;
    const longest = new Map<string, { userId: string; amount: number; startedAt: string; visibility: string }>();
    for (const activity of await activitiesForEvents(eventIds)) {
      if (!activity.eventId || !present.has(`${activity.eventId}:${activity.userId}`) || !inMonth(activity.startedAt)) continue;
      if (sports && !sports.includes(activity.sport)) continue;
      const amount = amountOf(activity);
      if (row.metric === "steps" && amount <= 0) continue;
      const slot = `${activity.eventId}:${activity.userId}`;
      if (!longest.has(slot) || amount > longest.get(slot)!.amount) longest.set(slot, { userId: activity.userId, amount, startedAt: activity.startedAt, visibility: activity.visibility });
    }
    for (const activity of longest.values()) units.push({ userId: activity.userId, amount: activity.amount, at: activity.startedAt, listed: activity.visibility !== "only_me" });
  }
  units.sort((a, b) => a.at.localeCompare(b.at));
  let progress = 0;
  let completedAt: string | undefined;
  const perMember = new Map<string, { progress: number; lastAt: string; listed: boolean }>();
  for (const unit of units) {
    progress += unit.amount;
    if (!completedAt && progress >= row.target) completedAt = unit.at;
    if (isGuestHolder(unit.userId)) continue;
    const entry = perMember.get(unit.userId) ?? { progress: 0, lastAt: unit.at, listed: false };
    entry.progress += unit.amount;
    entry.lastAt = unit.at > entry.lastAt ? unit.at : entry.lastAt;
    entry.listed ||= unit.listed;
    perMember.set(unit.userId, entry);
  }
  const result = { units, progress, completedAt, perMember };
  cache.set(row.$id, { at: now, key, tally: result });
  if (completedAt && !row.notifiedAt) await announceCompletion(row, perMember);
  return result;
}

async function announceCompletion(row: ChallengeDoc, perMember: Tally["perMember"]): Promise<void> {
  const notifiedAt = new Date().toISOString();
  row.notifiedAt = notifiedAt;
  await updateRow<ChallengeRow>("challenges", row.$id, { notifiedAt });
  for (const userId of perMember.keys()) await notify(userId, "challenge_completed", null, { subject: { type: "challenge", id: row.$id, title: row.title } }).catch(() => undefined);
}

/** Members ranked by progress (ties: who got there first). Ranks count everyone, listed or not. */
function ranked(t: Tally): { userId: string; progress: number; lastAt: string; listed: boolean; rank: number }[] {
  return [...t.perMember].map(([userId, entry]) => ({ userId, ...entry }))
    .sort((a, b) => b.progress - a.progress || a.lastAt.localeCompare(b.lastAt))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

async function clubRefOf(slug: string): Promise<ClubRef> {
  const club = await getCommunityBySlug(slug).catch(() => undefined);
  return { slug, name: club?.name ?? slug, ...(club?.crestUrl ? { crestUrl: club.crestUrl } : {}) };
}

async function shape(viewer: Viewer | null, row: ChallengeDoc, club?: ClubRef): Promise<Challenge> {
  const t = await tally(row);
  const mine = viewer ? ranked(t).find(entry => entry.userId === viewer.id) : undefined;
  return {
    id: row.$id, club: club ?? await clubRefOf(row.communitySlug), month: row.month, title: row.title, metric: row.metric, target: row.target,
    ...(row.sports ? { sports: JSON.parse(row.sports) as Sport[] } : {}),
    progress: t.progress, percent: Math.min(100, Math.floor((t.progress / row.target) * 100)), contributorsCount: t.perMember.size,
    ...(t.completedAt ? { completedAt: t.completedAt } : {}),
    ...(viewer ? { mine: mine ? { progress: mine.progress, rank: mine.rank } : { progress: 0 } } : {}),
    ...monthBounds(row.month),
  };
}

// ---- Reading ----

async function clubOr404(slug: string) {
  const club = await getCommunityBySlug(slug).catch(() => undefined);
  if (!club) throw new HttpError(404, "NOT_FOUND", "That club wasn’t found.");
  return { slug: club.slug, name: club.name, ...(club.crestUrl ? { crestUrl: club.crestUrl } : {}) } as ClubRef;
}

export async function getClubChallenge(viewer: Viewer | null, slug: string, month?: string | null): Promise<{ challenge: Challenge | null }> {
  requireFeature("challenges");
  const club = await clubOr404(slug);
  const wanted = month || istMonth();
  if (!MONTH.test(wanted)) throw validation({ month: "Use YYYY-MM" });
  const row = await getRow<ChallengeRow>("challenges", challengeId(slug, wanted));
  return { challenge: row ? await shape(viewer, row, club) : null };
}

/** Past challenges, newest month first. */
export async function listClubChallenges(viewer: Viewer | null, slug: string, cursor: string | null, limit: number): Promise<Page<Challenge>> {
  requireFeature("challenges");
  const club = await clubOr404(slug);
  const current = istMonth();
  const rows = (await listRows<ChallengeRow>("challenges", [Query.equal("communitySlug", slug)])).filter(row => row.month < current);
  const page = paginate(sortBy(rows, row => row.month, row => row.$id), row => row.month, row => row.$id, cursor, limit);
  return { items: await Promise.all(page.items.map(row => shape(viewer, row, club))), nextCursor: page.nextCursor };
}

/** Contributors who may be named to this viewer; the rest are `others`. */
export async function listContributions(viewer: Viewer | null, id: string, cursor: string | null, limit: number): Promise<Page<Contribution> & { others: number }> {
  requireFeature("challenges");
  const row = /^ch_[A-Za-z0-9]{8,33}$/.test(id) ? await getRow<ChallengeRow>("challenges", id) : null;
  if (!row) throw new HttpError(404, "NOT_FOUND", "That challenge wasn’t found.");
  const all = ranked(await tally(row));
  const ids = all.map(entry => entry.userId);
  const [graph, profiles, settings] = await Promise.all([loadGraph(viewer?.id ?? null), profilesByIds(ids), readSettingsMany(ids)]);
  const named = all.filter(entry => entry.userId === viewer?.id || nameable(graph, entry, profiles.get(entry.userId), isMinor(settings.get(entry.userId) ?? {})));
  const page = paginate(named.map(entry => ({ ...entry, key: String(entry.rank).padStart(8, "0") })), entry => entry.key, entry => entry.userId, cursor, limit, "asc");
  return {
    items: page.items.map(entry => ({ person: personRef(profiles.get(entry.userId)!), progress: entry.progress, rank: entry.rank, lastAt: entry.lastAt })),
    nextCursor: page.nextCursor,
    others: all.length - named.length,
  };
}

/** Named only if the viewer could see them and they share activity; never minors, nor only_me-only contributions. */
function nameable(graph: Graph, entry: { userId: string; listed: boolean }, profile: ProfileRow | undefined, minor: boolean): boolean {
  if (!profile || !entry.listed || minor || !profile.showActivity) return false;
  if (graph.blocked.has(entry.userId)) return false;
  return canSeePerson(graph, profile);
}

/** This month's challenges of the clubs I follow (active memberships). */
export async function myChallenges(viewer: Viewer): Promise<{ challenges: Challenge[] }> {
  requireFeature("challenges");
  const memberships = await listAppwriteDocuments<{ communityId: string; status: string }>(appwriteCollections.memberships, [AppwriteQuery.equal("userId", viewer.id)]);
  const active = new Set(memberships.filter(row => row.status === "active").map(row => row.communityId));
  const slugs = (await getCommunities()).filter(club => active.has(club.id)).map(club => club.slug);
  const month = istMonth();
  const rows = (await Promise.all(slugs.map(slug => getRow<ChallengeRow>("challenges", challengeId(slug, month))))).filter((row): row is ChallengeDoc => Boolean(row));
  return { challenges: await Promise.all(rows.map(row => shape(viewer, row))) };
}

// ---- Organizers ----

export const challengeInputSchema = z.object({
  title: z.string().trim().min(3, "At least 3 characters").max(80, "At most 80 characters"),
  metric: z.enum(["distance", "sessions", "steps"]),
  target: z.number().int("A whole number").positive(),
  sports: z.array(z.enum(SPORTS as unknown as [Sport, ...Sport[]])).min(1).max(SPORTS.length).optional(),
}).strict();

async function assertOrganizer(viewer: Viewer, slug: string): Promise<void> {
  await clubOr404(slug);
  if (isAdmin(viewer)) return;
  if (!(await clubOrganizerIds(slug)).includes(viewer.id)) throw new HttpError(403, "FORBIDDEN", "Only this club’s organizers can set its challenge.");
}

function openMonth(month: string): void {
  if (!MONTH.test(month)) throw validation({ month: "Use YYYY-MM" });
  if (month < istMonth()) throw new HttpError(409, "MONTH_CLOSED", "That month is over.");
}

export async function putChallenge(viewer: Viewer, slug: string, month: string, value: unknown): Promise<{ challenge: Challenge }> {
  requireFeature("challenges");
  openMonth(month);
  await assertOrganizer(viewer, slug);
  const input = parseInput(challengeInputSchema, value);
  if (input.metric === "sessions" && input.target > 100_000) throw validation({ target: "At most 100,000 sessions" });
  if (input.metric === "distance" && (input.target < 1000 || input.target > 100_000_000)) throw validation({ target: "Between 1 km and 100,000 km (in metres)" });
  if (input.metric === "steps" && (input.target < 1000 || input.target > 100_000_000)) throw validation({ target: "Between 1,000 and 100,000,000 steps" });
  if (input.metric === "sessions" && input.sports) throw validation({ sports: "Only for distance and steps challenges" });
  const id = challengeId(slug, month);
  const existing = await getRow<ChallengeRow>("challenges", id);
  if (existing && existing.metric !== input.metric && (await tally(existing)).progress > 0) throw new HttpError(409, "METRIC_LOCKED", "The metric can’t change once there’s progress.");
  const now = new Date().toISOString();
  const row = await putRow<ChallengeRow>("challenges", id, {
    communitySlug: slug, month, title: input.title, metric: input.metric, target: input.target,
    sports: input.sports ? JSON.stringify([...new Set(input.sports)]) : "",
    createdBy: existing?.createdBy ?? viewer.id, createdAt: existing?.createdAt ?? now, updatedAt: now,
    // A new target may be reached again; tell people once per goal.
    notifiedAt: existing && existing.target === input.target && existing.metric === input.metric ? existing.notifiedAt ?? null : null,
  });
  cache.delete(id);
  return { challenge: await shape(viewer, row) };
}

export async function deleteChallenge(viewer: Viewer, slug: string, month: string): Promise<{ deleted: true }> {
  requireFeature("challenges");
  openMonth(month);
  await assertOrganizer(viewer, slug);
  await deleteRow("challenges", challengeId(slug, month));
  cache.delete(challengeId(slug, month));
  return { deleted: true };
}

/** For the scheduler: settles this month's challenges so completion notifications go out without a read. */
export async function settleChallenges(): Promise<number> {
  if (!isTableConfigured("challenges")) return 0;
  const rows = await listRows<ChallengeRow>("challenges", [Query.equal("month", istMonth())]);
  for (const row of rows) await tally(row);
  return rows.length;
}
