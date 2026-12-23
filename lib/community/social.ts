import "server-only";

import { z } from "@/lib/zod";
import { HttpError } from "@/lib/http";
import { DAY, MINUTE, paginate, parseInput, rateLimit, sortBy, type Page, type Viewer } from "@/lib/community/api";
import { isTableConfigured, requireFeature } from "@/lib/community/config";
import {
  blockId, canSeeActivity, followId, loadGraph, loadPair, personRef, profileById, profileByUsername, profilesByIds,
  type BlockRow, type FollowRow, type Graph, type PersonRef, type ProfileRow,
} from "@/lib/community/people";
import { isMinor, readSettings, readSettingsMany } from "@/lib/community/settings";
import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments } from "@/lib/appwrite/database";
import { countRows, createRow, deleteRow, getRow, keyId, listRows, Query, updateRow } from "@/lib/community/store";
import { notify, notifyAfterResponse } from "@/lib/community/notify";
import { participantTokenFromQr } from "@/lib/check-in-qr";
import { verifyParticipantCheckInToken } from "@/lib/services/participation";

export type FollowState = "none" | "requested" | "following";
export interface PersonCard extends PersonRef { followState: FollowState; followsYou: boolean; sharedSessions?: number }

export { followId, blockId };

const notFound = (what = "That profile isn’t available.") => new HttpError(404, "NOT_FOUND", what);

/** The person behind a username, unless they and the viewer have blocked each other (then: NOT_FOUND, nothing leaks). */
async function target(viewer: Viewer | null, username: string, graph?: Graph): Promise<{ person: ProfileRow; graph: Graph }> {
  const [person, loaded] = await Promise.all([profileByUsername(username), graph ?? loadGraph(viewer?.id ?? null)]);
  if (!person || loaded.blocked.has(person.userId)) throw notFound();
  return { person, graph: loaded };
}

export function followStateOf(graph: Graph, userId: string): FollowState {
  return graph.following.has(userId) ? "following" : graph.requested.has(userId) ? "requested" : "none";
}

export function cardOf(graph: Graph, profile: ProfileRow, extra: Partial<PersonCard> = {}): PersonCard {
  return { ...personRef(profile), followState: followStateOf(graph, profile.userId), followsYou: graph.followers.has(profile.userId), ...extra };
}

// ---- Following ----

export async function follow(viewer: Viewer, username: string): Promise<{ followState: "following" | "requested" }> {
  requireFeature("social");
  const person = await profileByUsername(username);
  if (person?.userId === viewer.id) throw new HttpError(400, "CANNOT_FOLLOW_SELF", "You can’t follow yourself.");
  const graph = person ? await loadPair(viewer.id, person.userId) : null;
  if (!person || !graph || graph.blocked.has(person.userId)) throw notFound();
  const current = followStateOf(graph, person.userId);
  if (current !== "none") return { followState: current };
  try {
    rateLimit("follow", viewer.id, 200, DAY);
  } catch (error) {
    if (error instanceof HttpError) throw new HttpError(429, "FOLLOW_LIMIT", "You’ve followed a lot of people today. Try again tomorrow.", error.retryAfter, error.details);
    throw error;
  }
  // Every follow is a request the person accepts or ignores (declining isn't told), public profile or not.
  const status = "requested" as const;
  const { row, created } = await createRow<FollowRow>("follows", followId(viewer.id, person.userId), { followerId: viewer.id, followeeId: person.userId, status, createdAt: new Date().toISOString() });
  if (created) await notifyAfterResponse(() => notify(person.userId, status === "requested" ? "follow_request" : "follow", viewer.id, { subject: { type: "person", id: viewer.id } }));
  return { followState: row.status };
}

export async function unfollow(viewer: Viewer, username: string): Promise<{ followState: "none" }> {
  requireFeature("social");
  const person = await profileByUsername(username);
  if (person) await deleteRow("follows", followId(viewer.id, person.userId));
  return { followState: "none" };
}

/** Followers or following of a person: NOT_FOUND for a private profile unless the viewer is an approved follower. */
export async function listFollows(viewer: Viewer | null, username: string, which: "followers" | "following", cursor: string | null, limit: number): Promise<Page<PersonCard>> {
  requireFeature("social");
  const { person, graph } = await target(viewer, username);
  if (person.userId !== viewer?.id && person.visibility !== "public" && !graph.following.has(person.userId)) throw notFound();
  const rows = await listRows<FollowRow>("follows", [Query.equal(which === "followers" ? "followeeId" : "followerId", person.userId), Query.equal("status", "following")]);
  const other = (row: FollowRow) => which === "followers" ? row.followerId : row.followeeId;
  return cardsPage(graph, rows.filter(row => !graph.blocked.has(other(row))), other, cursor, limit);
}

async function cardsPage<T extends { $id: string; createdAt: string }>(graph: Graph, rows: T[], userOf: (row: T) => string, cursor: string | null, limit: number): Promise<Page<PersonCard>> {
  const page = paginate(sortBy(rows, row => row.createdAt, row => row.$id), row => row.createdAt, row => row.$id, cursor, limit);
  const profiles = await profilesByIds(page.items.map(userOf));
  return { items: page.items.flatMap(row => profiles.get(userOf(row)) ? [cardOf(graph, profiles.get(userOf(row))!)] : []), nextCursor: page.nextCursor };
}

export async function listFollowRequests(viewer: Viewer, cursor: string | null, limit: number): Promise<Page<PersonCard>> {
  requireFeature("social");
  const graph = await loadGraph(viewer.id);
  const rows = await listRows<FollowRow>("follows", [Query.equal("followeeId", viewer.id), Query.equal("status", "requested")]);
  return cardsPage(graph, rows.filter(row => !graph.blocked.has(row.followerId)), row => row.followerId, cursor, limit);
}

async function requestFrom(viewer: Viewer, username: string) {
  const person = await profileByUsername(username);
  const row = person ? await getRow<FollowRow>("follows", followId(person.userId, viewer.id)) : null;
  return { person, row };
}

export async function acceptFollowRequest(viewer: Viewer, username: string): Promise<{ accepted: true }> {
  requireFeature("social");
  const { person, row } = await requestFrom(viewer, username);
  if (!person || !row || row.status !== "requested") throw notFound("That request isn’t there any more.");
  await updateRow<FollowRow>("follows", row.$id, { status: "following" });
  await notifyAfterResponse(() => notify(person.userId, "follow_accepted", viewer.id, { subject: { type: "person", id: viewer.id } }));
  return { accepted: true };
}

/** The requester isn't told. */
export async function declineFollowRequest(viewer: Viewer, username: string): Promise<{ declined: true }> {
  requireFeature("social");
  const { row } = await requestFrom(viewer, username);
  if (row?.status === "requested") await deleteRow("follows", row.$id);
  return { declined: true };
}

export async function removeFollower(viewer: Viewer, username: string): Promise<{ removed: true }> {
  requireFeature("social");
  const person = await profileByUsername(username);
  if (person) await deleteRow("follows", followId(person.userId, viewer.id));
  return { removed: true };
}

// ---- Blocking ----

/** Follows both ways and kudos between them go; each disappears from the other's views. The blocked person isn't told. */
export async function block(viewer: Viewer, username: string): Promise<{ blocked: true }> {
  requireFeature("social");
  const person = await profileByUsername(username);
  if (!person) throw notFound();
  if (person.userId === viewer.id) throw new HttpError(400, "CANNOT_BLOCK_SELF", "You can’t block yourself.");
  await createRow<BlockRow>("blocks", blockId(viewer.id, person.userId), { blockerId: viewer.id, blockedId: person.userId, createdAt: new Date().toISOString() });
  await Promise.all([deleteRow("follows", followId(viewer.id, person.userId)), deleteRow("follows", followId(person.userId, viewer.id))]);
  if (isTableConfigured("kudos")) {
    const kudos = [
      ...await listRows<{ userId: string; ownerId: string }>("kudos", [Query.equal("userId", viewer.id), Query.equal("ownerId", person.userId)]),
      ...await listRows<{ userId: string; ownerId: string }>("kudos", [Query.equal("userId", person.userId), Query.equal("ownerId", viewer.id)]),
    ];
    for (const row of kudos) await deleteRow("kudos", row.$id);
  }
  return { blocked: true };
}

export async function unblock(viewer: Viewer, username: string): Promise<{ blocked: false }> {
  requireFeature("social");
  const person = await profileByUsername(username);
  if (person) await deleteRow("blocks", blockId(viewer.id, person.userId));
  return { blocked: false };
}

export async function listBlocked(viewer: Viewer, cursor: string | null, limit: number): Promise<Page<PersonRef>> {
  requireFeature("social");
  const rows = await listRows<BlockRow>("blocks", [Query.equal("blockerId", viewer.id)]);
  const page = paginate(sortBy(rows, row => row.createdAt, row => row.$id), row => row.createdAt, row => row.$id, cursor, limit);
  const profiles = await profilesByIds(page.items.map(row => row.blockedId));
  return { items: page.items.flatMap(row => profiles.get(row.blockedId) ? [personRef(profiles.get(row.blockedId)!)] : []), nextCursor: page.nextCursor };
}

// ---- Profile additions ----

export async function profileSocial(viewerId: string | null, userId: string): Promise<{ followState: FollowState; followsYou: boolean; requestedYou: boolean; followersCount: number; followingCount: number } | null> {
  if (!isTableConfigured("follows")) return null;
  // Only this pair's rows and two counts: not every row of the viewer's graph, nor every follower of the profile.
  const [graph, followersCount, followingCount] = await Promise.all([
    loadPair(viewerId, userId),
    countRows("follows", [Query.equal("followeeId", userId), Query.equal("status", "following")]),
    countRows("follows", [Query.equal("followerId", userId), Query.equal("status", "following")]),
  ]);
  if (graph.blocked.has(userId)) return null;
  return { followState: followStateOf(graph, userId), followsYou: graph.followers.has(userId), requestedYou: graph.requestsIn.has(userId), followersCount, followingCount };
}

/** Whether viewer and the profile's owner have blocked each other (profile lookups between them are NOT_FOUND). */
export async function isBlockedBetween(viewerId: string | null, userId: string): Promise<boolean> {
  if (!viewerId || !isTableConfigured("blocks")) return false;
  return (await loadPair(viewerId, userId)).blocked.has(userId);
}

// ---- Reports ----

export const reportSchema = z.object({
  subjectType: z.enum(["comment", "activity", "session_post", "member_post", "person"]),
  subjectId: z.string().trim().min(1).max(64),
  reason: z.enum(["spam", "harassment", "inappropriate", "unsafe", "fake", "other"]),
  note: z.string().trim().max(500).optional(),
}).strict();

export interface ReportRow {
  reporterId: string; subjectType: string; subjectId: string; subjectOwnerId?: string | null;
  reason: string; note?: string | null; snapshot: string; status: "open" | "confirmed" | "dismissed"; createdAt: string;
}

/** What each subject type looks like to the reporter, for the admin queue's snapshot (NOT_FOUND when they can't see it). */
export type SubjectSnapshot = (viewer: Viewer, id: string) => Promise<{ ownerId?: string; snapshot: Record<string, unknown> } | null>;
const snapshots: Partial<Record<z.infer<typeof reportSchema>["subjectType"], SubjectSnapshot>> = {
  person: async (_viewer, id) => {
    const person = await profileByUsername(id) ?? await profileById(id);
    return person ? { ownerId: person.userId, snapshot: { username: person.username, displayName: person.displayName, avatarUrl: person.avatarUrl } } : null;
  },
  activity: async (viewer, id) => {
    const { getActivityRow } = await import("@/lib/community/activities");
    const row = await getActivityRow(id);
    if (!row) return null;
    const [graph, owner, settings] = await Promise.all([loadGraph(viewer.id), profileById(row.userId), readSettings(row.userId)]);
    if (!owner || !canSeeActivity(graph, row, owner, isMinor(settings))) return null;
    return { ownerId: row.userId, snapshot: { title: row.title, sport: row.sport, startedAt: row.startedAt, visibility: row.visibility } };
  },
  comment: async (viewer, id) => isTableConfigured("comments") ? (await import("@/lib/community/engagement")).commentSnapshot(viewer, id) : null,
  session_post: async (viewer, id) => isTableConfigured("sessionPosts") ? (await import("@/lib/community/engagement")).sessionPostSnapshot(viewer, id) : null,
  member_post: async (viewer, id) => {
    if (!isTableConfigured("memberPosts")) return null;
    const { getMemberPostRow, memberPostSubject } = await import("@/lib/community/member-posts");
    const [row, graph] = await Promise.all([getMemberPostRow(id), loadGraph(viewer.id)]);
    if (!row || !(await memberPostSubject(viewer, id, graph))) return null;
    return { ownerId: row.userId, snapshot: { body: row.body, photos: row.photos, eventSlug: row.eventSlug, createdAt: row.createdAt } };
  },
};

export async function report(viewer: Viewer, value: unknown): Promise<{ reported: true }> {
  requireFeature("social");
  const input = parseInput(reportSchema, value);
  const id = keyId("rp_", viewer.id, input.subjectType, input.subjectId);
  if (await getRow<ReportRow>("reports", id)) return { reported: true };
  const describe = snapshots[input.subjectType];
  const subject = describe ? await describe(viewer, input.subjectId) : null;
  if (!subject) throw new HttpError(404, "NOT_FOUND", "That isn’t available any more.");
  rateLimit("report", viewer.id, 20, DAY);
  await createRow<ReportRow>("reports", id, {
    reporterId: viewer.id, subjectType: input.subjectType, subjectId: input.subjectId, subjectOwnerId: subject.ownerId ?? null,
    reason: input.reason, note: input.note ?? null, snapshot: JSON.stringify(subject.snapshot).slice(0, 4000), status: "open", createdAt: new Date().toISOString(),
  });
  if (input.subjectType === "comment") await (await import("@/lib/community/engagement")).hideIfReported(input.subjectId, await reportCount("comment", input.subjectId));
  return { reported: true };
}

/** Distinct reporters of a subject. */
export async function reportCount(subjectType: string, subjectId: string): Promise<number> {
  const rows = await listRows<ReportRow>("reports", [Query.equal("subjectType", subjectType), Query.equal("subjectId", subjectId)]);
  return new Set(rows.map(row => row.reporterId)).size;
}


// ---- Finding people ----

/**
 * People by username, name or Fitness ID: every account, private ones too (following is always a request they
 * answer). Never pairs a minor with an adult; blocks either way and the viewer are left out.
 */
export async function searchPeople(viewer: Viewer, raw: string, limit = 20): Promise<{ people: PersonCard[] }> {
  requireFeature("social");
  rateLimit("people-search", viewer.id, 60, MINUTE);
  const q = raw.trim().replace(/^@/, "").slice(0, 40);
  if (q.length < 2) return { people: [] };
  const lower = q.toLowerCase();
  const title = q.replace(/\b\p{L}/gu, letter => letter.toUpperCase());
  const safe = async (queries: string[]) => {
    try { return await listAppwriteDocuments<ProfileRow & { $id: string }>(appwriteCollections.profiles, [...queries, Query.limit(25)]); } catch { return []; }
  };
  const [byUsername, byFitnessId, byName, byNameTitle, byNameText] = await Promise.all([
    safe([Query.startsWith("username", lower)]),
    safe([Query.equal("fitnessId", q.toUpperCase())]),
    safe([Query.startsWith("displayName", q)]),
    title !== q ? safe([Query.startsWith("displayName", title)]) : Promise.resolve([]),
    // Needs the profiles_name_search full-text index (npm run appwrite:setup); without it this adds nothing.
    safe([Query.search("displayName", q)]),
  ]);
  const rows = new Map<string, ProfileRow & { $id: string }>();
  for (const row of [...byUsername, ...byFitnessId, ...byName, ...byNameTitle, ...byNameText]) rows.set(row.$id, row);
  rows.delete(viewer.id);
  if (!rows.size) return { people: [] };
  const ids = [...rows.keys()];
  const [graph, me, profiles, settings] = await Promise.all([loadGraph(viewer.id), readSettings(viewer.id), profilesByIds(ids), readSettingsMany(ids)]);
  const iAmMinor = isMinor(me);
  const exact = (profile: ProfileRow) => profile.username.toLowerCase() === lower || profile.fitnessId.toUpperCase() === q.toUpperCase();
  const rank = (profile: ProfileRow) => exact(profile) ? 0 : graph.following.has(profile.userId) || graph.followers.has(profile.userId) ? 1 : profile.username.startsWith(lower) ? 2 : 3;
  const people = ids.flatMap(userId => {
    const profile = profiles.get(userId);
    if (!profile || profile.userId === viewer.id || graph.blocked.has(userId)) return [];
    const stored = settings.get(userId) ?? {};
    if (isMinor(stored) !== iAmMinor) return [];
    return [profile];
  }).sort((a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username))
    .slice(0, Math.max(1, Math.min(30, limit)));
  return { people: people.map(profile => cardOf(graph, profile)) };
}

/**
 * Whose .fit card this is: the check-in QR on someone's card (NF-CHECKIN:…, short-lived and signed), scanned in
 * person to follow them. Only the username comes back, nothing the card doesn't already show; blocks either way are
 * NOT_FOUND. An expired code asks for a fresh one, like at the check-in desk.
 */
export async function personFromCode(viewer: Viewer, code: unknown): Promise<{ username: string }> {
  requireFeature("social");
  rateLimit("people-code", viewer.id, 30, MINUTE);
  if (typeof code !== "string" || code.length > 4096) throw new HttpError(400, "CODE_INVALID", "That isn’t a .fit card code.");
  let token: string;
  try { token = participantTokenFromQr(code); } catch { throw new HttpError(400, "CODE_INVALID", "That isn’t a .fit card code."); }
  const { fitnessId } = verifyParticipantCheckInToken(token);
  const [row] = await listAppwriteDocuments<ProfileRow & { $id: string }>(appwriteCollections.profiles, [Query.equal("fitnessId", fitnessId), Query.limit(1)]);
  const graph = await loadGraph(viewer.id);
  const userId = row ? row.userId || row.$id : null;
  if (!row || !userId || graph.blocked.has(userId)) throw notFound();
  return { username: row.username };
}
