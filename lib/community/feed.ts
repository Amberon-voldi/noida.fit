import "server-only";

import { z } from "@/lib/zod";
import { computeBadges, earnedBadges, type EarnedBadge } from "@/lib/achievements";
import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query as AppwriteQuery } from "@/lib/appwrite/database";
import { getCommunities, getEvents } from "@/lib/data";
import { getAccountParticipation, isGuestHolder } from "@/lib/services/participation";
import { DAY, paginate, parseInput, sortBy, validation, type Page, type Viewer } from "@/lib/community/api";
import { shapeActivities, viewContext, visibleTo, type ActivityRow, type ActivitySummary } from "@/lib/community/activities";
import { isFeatureOn, requireFeature } from "@/lib/community/config";
import { canSeePerson, loadGraph, personRef, profilesByIds, type Graph, type PersonRef, type ProfileRow } from "@/lib/community/people";
import { clubsOf, postReason, recentPosts, shapeMemberPosts, type MemberPost, type MemberPostDoc } from "@/lib/community/member-posts";
import { buildDueSessionPosts, shapeSessionPosts, type SessionPost, type SessionPostRow } from "@/lib/community/session-posts";
import { isMinor, readSettings, readSettingsMany, resolveSettings, writeSettings, type StoredSettings } from "@/lib/community/settings";
import { listRows, listRowsIn, Query, type Doc } from "@/lib/community/store";
import type { Event } from "@/types/event";

/** Why an item is in this feed: the strongest reason wins. */
export type FeedReason = "you" | "following" | "club" | "trained_with";
type ClubRef = { slug: string; name: string; crestUrl?: string };
export type FeedItem = { id: string; at: string; reason: FeedReason } & (
  | { kind: "session_post"; post: SessionPost }
  | { kind: "activity"; activity: ActivitySummary }
  | { kind: "club_session_announced"; club: ClubRef; event: Event }
  | { kind: "badge_earned"; person: PersonRef; badge: EarnedBadge }
  | { kind: "member_joined_club"; person: PersonRef; club: ClubRef }
  | { kind: "post"; post: MemberPost }
);
type Kind = FeedItem["kind"];

/** A feed entry before it's shaped for the page: kind, what it points at, when and why. */
interface Candidate { id: string; at: string; kind: Kind; ref: string; reason: FeedReason; payload?: unknown }

export const FEED_DAYS = 90;
const STRENGTH: Record<FeedReason, number> = { you: 4, following: 3, club: 2, trained_with: 1 };
const KIND_CODE: Record<Kind, string> = { session_post: "s", activity: "a", club_session_announced: "e", badge_earned: "b", member_joined_club: "m", post: "p" };

/** Item IDs carry their time, so `feed/seen` needs no lookup: `<kind>-<ms base36>-<ref>`. */
const itemId = (kind: Kind, atMs: number, ref: string) => `${KIND_CODE[kind]}-${atMs.toString(36)}-${ref}`;
export function itemTime(id: string): number | null {
  const match = /^[sabemp]-([0-9a-z]{1,12})-[A-Za-z0-9_.:-]{1,80}$/.exec(id);
  if (!match) return null;
  const ms = parseInt(match[1], 36);
  return Number.isFinite(ms) ? ms : null;
}

const istDay = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

interface Sources { graph: Graph; candidates: Candidate[] }

/** Every item the viewer may see in the last 90 days, privacy-filtered, newest first (fan-out on read). */
async function candidatesFor(viewer: Viewer, now = Date.now()): Promise<Sources> {
  const graph = await loadGraph(viewer.id);
  const cutoff = now - FEED_DAYS * DAY;
  const cutoffIso = new Date(cutoff).toISOString();
  const following = [...graph.following].filter(id => !graph.blocked.has(id));
  const [myCheckins, myMemberships, communities, events] = await Promise.all([
    listAppwriteDocuments<{ eventId: string; userId: string; timestamp: string }>(appwriteCollections.checkins, [AppwriteQuery.equal("userId", viewer.id)]),
    listAppwriteDocuments<{ communityId: string; status: string }>(appwriteCollections.memberships, [AppwriteQuery.equal("userId", viewer.id)]),
    getCommunities(),
    getEvents(),
  ]);
  const clubById = new Map(communities.map(club => [club.id, club]));
  const myClubs = new Set(myMemberships.filter(row => row.status === "active").map(row => clubById.get(row.communityId)?.slug).filter((slug): slug is string => Boolean(slug)));
  const myEvents = new Set(myCheckins.map(row => row.eventId));

  // People who trained with me: checked in at the same sessions within the window.
  const recentEvents = myCheckins.filter(row => row.timestamp >= cutoffIso).map(row => row.eventId);
  const shared = recentEvents.length ? await listAppwriteDocuments<{ eventId: string; userId: string }>(appwriteCollections.checkins, [AppwriteQuery.equal("eventId", recentEvents.slice(0, 100))]) : [];
  const trainedWith = new Set(shared.map(row => row.userId).filter(id => id !== viewer.id && !isGuestHolder(id) && !graph.blocked.has(id)));

  const people = [...new Set([viewer.id, ...following, ...trainedWith])];
  const [profiles, settings] = await Promise.all([profilesByIds(people), readSettingsMany(people)]);
  const out: Candidate[] = [];
  const add = (candidate: Omit<Candidate, "id">, key: string) => out.push({ ...candidate, id: itemId(candidate.kind, Date.parse(candidate.at), key) });

  // Activities: mine; people I follow (everyone/followers); people I trained with (everyone).
  const activityRows = await listRowsIn<ActivityRow>("activities", "userId", people, [Query.greaterThanEqual("startedAt", cutoffIso)]);
  const ctx = await viewContext(viewer.id, [], graph);
  ctx.profiles = profiles; ctx.settings = settings;
  for (const row of activityRows) {
    const owner = profiles.get(row.userId);
    if (!owner) continue;
    let reason: FeedReason | null = null;
    if (row.userId === viewer.id) reason = "you";
    else if (!owner.showActivity || !visibleTo(ctx, row)) reason = null;
    else if (graph.following.has(row.userId)) reason = "following";
    else if (trainedWith.has(row.userId) && row.visibility === "everyone" && owner.visibility === "public" && !isMinor(settings.get(row.userId) ?? {})) reason = "trained_with";
    if (reason) add({ kind: "activity", ref: row.$id, at: row.startedAt, reason, payload: row }, row.$id);
  }

  // Session posts: sessions I checked in to, my clubs, and posts listing people I follow.
  await buildDueSessionPosts(events.filter(event => myEvents.has(event.id) || myClubs.has(event.communitySlug)), now).catch(() => 0);
  const postRows = await listRows<SessionPostRow>("sessionPosts", [Query.greaterThanEqual("createdAt", cutoffIso)]);
  const postCheckins = postRows.length ? await listAppwriteDocuments<{ eventId: string; userId: string }>(appwriteCollections.checkins, [AppwriteQuery.equal("eventId", postRows.slice(0, 100).map(row => row.eventId))]) : [];
  const listedFollowed = (eventId: string) => postCheckins.some(row => row.eventId === eventId && graph.following.has(row.userId) && isListed(graph, profiles.get(row.userId), settings.get(row.userId)));
  for (const row of postRows) {
    const reason: FeedReason | null = myEvents.has(row.eventId) ? "you" : listedFollowed(row.eventId) ? "following" : myClubs.has(row.communitySlug) ? "club" : null;
    if (reason) add({ kind: "session_post", ref: row.$id, at: row.createdAt, reason, payload: row }, row.$id);
  }

  // Members' posts: mine and people I follow; for public profiles also people in my clubs (or posting about one of
  // my clubs' sessions) and people I trained with. Private profiles: approved followers only.
  if (isFeatureOn("memberPosts")) {
    const memberRows = (await recentPosts(cutoffIso).catch(() => [] as MemberPostDoc[])).filter(row => !row.hidden && !graph.blocked.has(row.userId));
    const authors = [...new Set(memberRows.map(row => row.userId))];
    if (authors.length) {
      const [authorProfiles, authorClubs] = await Promise.all([profilesByIds(authors), clubsOf(authors.filter(id => id !== viewer.id))]);
      for (const row of memberRows) {
        const author = authorProfiles.get(row.userId);
        if (!author) continue;
        const reason = postReason(graph, row, author, myClubs, authorClubs.get(row.userId) ?? new Set(), trainedWith);
        if (reason) add({ kind: "post", ref: row.$id, at: row.createdAt, reason, payload: row }, row.$id);
      }
    }
  }

  // Sessions announced by my clubs: at most 3 per club per IST day, the newest.
  if (myClubs.size) {
    const docs = await listAppwriteDocuments<{ communitySlug: string; status: string }>(appwriteCollections.events, [AppwriteQuery.equal("communitySlug", [...myClubs].slice(0, 100)), AppwriteQuery.equal("status", "published")]);
    const byId = new Map(events.map(event => [event.id, event]));
    const perDay = new Map<string, number>();
    for (const doc of sortBy(docs.filter(doc => doc.$createdAt >= cutoffIso), doc => doc.$createdAt, doc => doc.$id)) {
      const event = byId.get(doc.$id);
      if (!event || event.rental) continue;
      const key = `${doc.communitySlug}:${istDay(Date.parse(doc.$createdAt))}`;
      if ((perDay.get(key) ?? 0) >= 3) continue;
      perDay.set(key, (perDay.get(key) ?? 0) + 1);
      add({ kind: "club_session_announced", ref: doc.$id, at: doc.$createdAt, reason: "club", payload: event }, doc.$id);
    }
  }

  // Badges: mine and people I follow (who share activity; private profiles only to approved followers).
  const badgePeople = [viewer.id, ...following].filter(id => id === viewer.id || (profiles.get(id)?.showActivity && canSeePerson(graph, profiles.get(id)!)));
  for (const userId of badgePeople.slice(0, 200)) {
    const participation = await getAccountParticipation(userId).catch(() => null);
    if (!participation) continue;
    for (const badge of earnedBadges(computeBadges(participation.participations, events, new Date(now)))) {
      if (badge.earnedAt < cutoffIso) continue;
      add({ kind: "badge_earned", ref: `${userId}.${badge.id}`, at: badge.earnedAt, reason: userId === viewer.id ? "you" : "following", payload: { userId, badge } }, `${badge.id}.${profiles.get(userId)?.username ?? "member"}`);
    }
  }

  // Clubs that people I follow joined (only if they show their communities).
  const joiners = following.filter(id => profiles.get(id)?.showCommunities && canSeePerson(graph, profiles.get(id)!));
  if (joiners.length) {
    const memberships = await listAppwriteDocuments<{ userId: string; communityId: string; status: string; createdAt: string }>(appwriteCollections.memberships, [AppwriteQuery.equal("userId", joiners.slice(0, 100))]);
    for (const row of memberships) {
      const club = clubById.get(row.communityId);
      if (row.status !== "active" || !club || !row.createdAt || row.createdAt < cutoffIso) continue;
      add({ kind: "member_joined_club", ref: row.$id, at: row.createdAt, reason: "following", payload: { userId: row.userId, club } }, row.$id);
    }
  }

  // One item per subject, with its strongest reason.
  const unique = new Map<string, Candidate>();
  for (const candidate of out) {
    const key = `${candidate.kind}:${candidate.ref}`;
    const current = unique.get(key);
    if (!current || STRENGTH[candidate.reason] > STRENGTH[current.reason]) unique.set(key, candidate);
  }
  return { graph, candidates: sortBy([...unique.values()].filter(item => item.at >= cutoffIso && Date.parse(item.at) <= now + 60_000), item => item.at, item => item.id) };
}

function isListed(graph: Graph, profile: ProfileRow | undefined, stored: StoredSettings | undefined): boolean {
  if (!profile || !profile.showActivity || !canSeePerson(graph, profile)) return false;
  const settings = stored ?? {};
  return resolveSettings(settings, profile.visibility).appearInSessionPosts && (!isMinor(settings) || graph.following.has(profile.userId));
}

const clubRef = (club: { slug: string; name: string; crestUrl?: string }): ClubRef => ({ slug: club.slug, name: club.name, ...(club.crestUrl ? { crestUrl: club.crestUrl } : {}) });

async function shape(viewer: Viewer, graph: Graph, page: Candidate[]): Promise<FeedItem[]> {
  const activityRows = page.filter(item => item.kind === "activity").map(item => item.payload as Doc<ActivityRow>);
  const postRows = page.filter(item => item.kind === "session_post").map(item => item.payload as Doc<SessionPostRow>);
  const memberRows = page.filter(item => item.kind === "post").map(item => item.payload as MemberPostDoc);
  const personIds = page.flatMap(item => item.kind === "badge_earned" || item.kind === "member_joined_club" ? [(item.payload as { userId: string }).userId] : []);
  const [ctx, posts, people, memberPosts] = await Promise.all([
    viewContext(viewer.id, [...new Set(activityRows.map(row => row.userId))], graph),
    shapeSessionPosts(viewer.id, postRows, graph),
    profilesByIds(personIds),
    shapeMemberPosts(viewer, memberRows, graph),
  ]);
  const memberById = new Map(memberPosts.map(post => [post.id, post]));
  ctx.trimAll = true;
  const summaries = new Map((await shapeActivities(ctx, activityRows, "summary")).map(item => [item.id, item as ActivitySummary]));
  const postById = new Map(posts.map(post => [post.id, post]));
  return page.flatMap((item): FeedItem[] => {
    const base = { id: item.id, at: item.at, reason: item.reason };
    if (item.kind === "activity") return summaries.has(item.ref) ? [{ ...base, kind: "activity", activity: summaries.get(item.ref)! }] : [];
    if (item.kind === "session_post") return postById.has(item.ref) ? [{ ...base, kind: "session_post", post: postById.get(item.ref)! }] : [];
    if (item.kind === "post") return memberById.has(item.ref) ? [{ ...base, kind: "post", post: memberById.get(item.ref)! }] : [];
    if (item.kind === "club_session_announced") {
      const event = item.payload as Event;
      return [{ ...base, kind: "club_session_announced", club: clubRef({ slug: event.communitySlug, name: event.communityName, crestUrl: event.communityCrestUrl }), event }];
    }
    if (item.kind === "badge_earned") {
      const { userId, badge } = item.payload as { userId: string; badge: EarnedBadge };
      return people.has(userId) ? [{ ...base, kind: "badge_earned", person: personRef(people.get(userId)!), badge }] : [];
    }
    const { userId, club } = item.payload as { userId: string; club: { slug: string; name: string; crestUrl?: string } };
    return people.has(userId) ? [{ ...base, kind: "member_joined_club", person: personRef(people.get(userId)!), club: clubRef(club) }] : [];
  });
}

/** GET /api/app/feed: newest `at` first, ties broken by id. */
export async function getFeed(viewer: Viewer, cursor: string | null, limit: number, now = Date.now()): Promise<Page<FeedItem>> {
  requireFeature("feed");
  const { graph, candidates } = await candidatesFor(viewer, now);
  const page = paginate(candidates, item => item.at, item => item.id, cursor, limit);
  return { items: await shape(viewer, graph, page.items), nextCursor: page.nextCursor };
}

export async function markFeedSeen(viewer: Viewer, value: unknown): Promise<{ ok: true }> {
  requireFeature("feed");
  const { upTo } = parseInput(z.object({ upTo: z.string().max(120) }).strict(), value);
  const at = itemTime(upTo);
  if (at === null) throw validation({ upTo: "Not a feed item" });
  await writeSettings(viewer.id, current => {
    const seen = current.feedSeenAt ? Date.parse(current.feedSeenAt) : 0;
    return at > seen ? { ...current, feedSeenAt: new Date(at).toISOString() } : current;
  });
  return { ok: true };
}

/** Me.feed: items newer than the last one seen, not counting my own. Capped at 99. */
export async function feedBadge(viewer: Viewer): Promise<{ unseen: number } | undefined> {
  if (!isFeatureOn("feed")) return undefined;
  const [stored, { candidates }] = await Promise.all([readSettings(viewer.id), candidatesFor(viewer)]);
  const seen = stored.feedSeenAt ?? "";
  return { unseen: Math.min(99, candidates.filter(item => item.reason !== "you" && item.at > seen).length) };
}
