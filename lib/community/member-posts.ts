import "server-only";

import { z } from "@/lib/zod";
import { uploadListingImage } from "@/lib/admin/media";
import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query as AppwriteQuery } from "@/lib/appwrite/database";
import { getCommunities, getEventBySlug } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { isMediaPath } from "@/lib/media";
import { DAY, HOUR, isAdmin, paginate, parseInput, rateLimit, sortBy, type Page, type Viewer } from "@/lib/community/api";
import { isTableConfigured, requireFeature } from "@/lib/community/config";
import { engagementFor, type KudosState } from "@/lib/community/hooks";
import { canSeePerson, loadGraph, personRef, profileByUsername, profilesByIds, type Graph, type PersonRef, type ProfileRow } from "@/lib/community/people";
import { createRow, deleteRow, getRow, keyId, listRows, parseJson, Query, type Doc } from "@/lib/community/store";

/**
 * Members' own posts (a few words, up to 4 photos, optionally the session they were at), shown in the feed of
 * people who can see their author: approved followers always; for public profiles also people in the same clubs,
 * in the tagged session's club, or who trained with them. Blocking hides them both ways. Row ID from
 * (author, clientId), so a retried create returns the same post.
 */
export interface MemberPostRow {
  userId: string; clientId: string; body: string; photos: string;
  eventId?: string | null; eventSlug?: string | null; eventTitle?: string | null; clubName?: string | null; communitySlug?: string | null;
  createdAt: string; hidden?: boolean;
}
export type MemberPostDoc = Doc<MemberPostRow>;

export interface MemberPost {
  id: string; author: PersonRef; body: string; photos: string[]; createdAt: string;
  link?: { eventSlug: string; eventTitle: string; clubName?: string };
  kudos: KudosState; commentsCount: number; mine: boolean; canDelete: boolean;
}

const MAX_PHOTOS = 4;
export const isMemberPostId = (id: string) => /^mp_[A-Za-z0-9]{8,33}$/.test(id);
const notFound = () => new HttpError(404, "NOT_FOUND", "This post isn’t available.");

export const memberPostSchema = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  body: z.string().trim().max(500, "At most 500 characters").default(""),
  photos: z.array(z.string().refine(isMediaPath, "Upload the photo first")).max(MAX_PHOTOS, `At most ${MAX_PHOTOS} photos`).default([]),
  eventSlug: z.string().trim().max(120).optional(),
}).strict().refine(input => input.body.length > 0 || input.photos.length > 0, { message: "Write something or add a photo", path: ["body"] });

export function getMemberPostRow(id: string): Promise<MemberPostDoc | null> {
  if (!isMemberPostId(id)) return Promise.resolve(null);
  return getRow<MemberPostRow>("memberPosts", id);
}

/** Each member's active clubs (by slug). */
export async function clubsOf(userIds: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(userIds.map(id => [id, new Set<string>()]));
  const unique = [...new Set(userIds)];
  if (!unique.length) return out;
  const communities = await getCommunities();
  const slugById = new Map(communities.map(club => [club.id, club.slug]));
  for (let index = 0; index < unique.length; index += 100) {
    const rows = await listAppwriteDocuments<{ userId: string; communityId: string; status: string }>(appwriteCollections.memberships, [AppwriteQuery.equal("userId", unique.slice(index, index + 100))]);
    for (const row of rows) {
      const slug = slugById.get(row.communityId);
      if (row.status === "active" && slug) out.get(row.userId)?.add(slug);
    }
  }
  return out;
}

export type PostReason = "you" | "following" | "club" | "trained_with";

/**
 * Why this viewer sees this post, or null if they may not. `viewerClubs` and `authorClubs` are club slugs;
 * `trainedWith` is who checked in at the same sessions as the viewer lately.
 */
export function postReason(graph: Graph, row: MemberPostRow, author: Pick<ProfileRow, "userId" | "visibility">, viewerClubs: Set<string>, authorClubs: Set<string>, trainedWith: Set<string>): PostReason | null {
  if (row.hidden) return null;
  if (graph.viewerId === row.userId) return "you";
  if (!canSeePerson(graph, author)) return null;
  if (graph.following.has(row.userId)) return "following";
  if (author.visibility !== "public") return null;
  if ((row.communitySlug && viewerClubs.has(row.communitySlug)) || [...authorClubs].some(slug => viewerClubs.has(slug))) return "club";
  if (trainedWith.has(row.userId)) return "trained_with";
  return null;
}

/** Posts shaped for one viewer, with kudos and comment counts. Rows whose author is gone are dropped. */
export async function shapeMemberPosts(viewer: Viewer | null, rows: MemberPostDoc[], graph: Graph): Promise<MemberPost[]> {
  if (!rows.length) return [];
  const [profiles, engagement] = await Promise.all([
    profilesByIds(rows.map(row => row.userId)),
    engagementFor("member_post", rows, graph),
  ]);
  return rows.flatMap(row => {
    const author = profiles.get(row.userId);
    if (!author) return [];
    const photos = parseJson<string[]>(row.photos, []).filter(isMediaPath).slice(0, MAX_PHOTOS);
    const entry = engagement.get(row.$id)!;
    const mine = viewer?.id === row.userId;
    return [{
      id: row.$id, author: personRef(author), body: row.body ?? "", photos, createdAt: row.createdAt,
      ...(row.eventSlug && row.eventTitle ? { link: { eventSlug: row.eventSlug, eventTitle: row.eventTitle, ...(row.clubName ? { clubName: row.clubName } : {}) } } : {}),
      kudos: entry.kudos, commentsCount: entry.commentsCount, mine, canDelete: mine || isAdmin(viewer),
    }];
  });
}

/** GET /api/app/posts/{id}: the post if the viewer may see its author (a public author's post is open to anyone with the link). */
export async function getMemberPost(viewer: Viewer | null, id: string): Promise<MemberPost> {
  requireFeature("memberPosts");
  const row = await getMemberPostRow(id);
  if (!row || row.hidden) throw notFound();
  const graph = await loadGraph(viewer?.id ?? null);
  const author = (await profilesByIds([row.userId])).get(row.userId);
  if (!author || !canSeePerson(graph, author)) throw notFound();
  const [post] = await shapeMemberPosts(viewer, [row], graph);
  if (!post) throw notFound();
  return post;
}

/**
 * GET /api/app/people/{username}/posts: a person's posts, newest first, under the same rule as opening one (anyone
 * who may see the person; private profiles and blocks: NOT_FOUND).
 */
export async function listPersonPosts(viewer: Viewer | null, username: string, cursor: string | null, limit: number): Promise<Page<MemberPost>> {
  requireFeature("memberPosts");
  const owner = await profileByUsername(username);
  const graph = await loadGraph(viewer?.id ?? null);
  if (!owner || !canSeePerson(graph, owner)) throw new HttpError(404, "NOT_FOUND", "That profile isn’t available.");
  const rows = (await listRows<MemberPostRow>("memberPosts", [Query.equal("userId", owner.userId)])).filter(row => !row.hidden);
  const sorted = sortBy(rows, row => row.createdAt, row => row.$id);
  const page = paginate(sorted, row => row.createdAt, row => row.$id, cursor, limit);
  return { items: await shapeMemberPosts(viewer, page.items, graph), nextCursor: page.nextCursor };
}

/** For kudos, comments and reports: the post if the viewer may see it, with its author as owner. */
export async function memberPostSubject(viewer: Viewer | null, id: string, graph: Graph): Promise<{ id: string; ownerId: string; title: string } | null> {
  const row = await getMemberPostRow(id);
  if (!row || row.hidden) return null;
  const author = (await profilesByIds([row.userId])).get(row.userId);
  if (!author || !canSeePerson(graph, author)) return null;
  const title = row.body ? row.body.slice(0, 60) : row.eventTitle ?? "your post";
  return { id: row.$id, ownerId: row.userId, title };
}

/** POST /api/app/posts: idempotent on (member, clientId). */
export async function createMemberPost(viewer: Viewer, value: unknown): Promise<{ post: MemberPost; created: boolean }> {
  requireFeature("memberPosts");
  const input = parseInput(memberPostSchema, value);
  const id = keyId("mp_", viewer.id, input.clientId);
  let row = await getRow<MemberPostRow>("memberPosts", id);
  let created = false;
  if (!row) {
    rateLimit("member-post", viewer.id, 20, HOUR);
    const event = input.eventSlug ? await getEventBySlug(input.eventSlug).catch(() => undefined) : undefined;
    if (input.eventSlug && !event) throw new HttpError(400, "EVENT_NOT_FOUND", "That session isn’t available any more. Post without it.");
    const result = await createRow<MemberPostRow>("memberPosts", id, {
      userId: viewer.id, clientId: input.clientId, body: input.body, photos: JSON.stringify(input.photos),
      eventId: event?.id ?? null, eventSlug: event?.slug ?? null, eventTitle: event?.title ?? null, clubName: event?.communityName ?? null, communitySlug: event?.communitySlug ?? null,
      createdAt: new Date().toISOString(), hidden: false,
    });
    row = result.row;
    created = result.created;
  }
  const graph = await loadGraph(viewer.id);
  const [post] = await shapeMemberPosts(viewer, [row], graph);
  if (!post) throw new HttpError(409, "PROFILE_REQUIRED", "Finish your profile before posting.");
  return { post, created };
}

/** DELETE /api/app/posts/{id}: the author or an admin. Its kudos and comments go with it. */
export async function deleteMemberPost(viewer: Viewer, id: string): Promise<{ deleted: true }> {
  requireFeature("memberPosts");
  const row = await getMemberPostRow(id);
  if (!row) throw notFound();
  if (row.userId !== viewer.id && !isAdmin(viewer)) throw new HttpError(403, "FORBIDDEN", "You can only delete your own posts.");
  await deleteRow("memberPosts", row.$id);
  for (const table of ["kudos", "comments"] as const) {
    if (!isTableConfigured(table)) continue;
    const rows = await listRows(table, [Query.equal("subjectType", "member_post"), Query.equal("subjectId", row.$id)]);
    for (const item of rows) await deleteRow(table, item.$id);
  }
  return { deleted: true };
}

/** POST /api/app/posts/photos: one image (5 MB max), stored as a public /media file for a post. */
export async function uploadPostPhoto(viewer: Viewer, file: unknown): Promise<{ path: string }> {
  requireFeature("memberPosts");
  rateLimit("member-post-photo", viewer.id, 40, DAY);
  const { path } = await uploadListingImage(file);
  return { path };
}

/** Every post since `sinceIso` (the feed's window); the feed keeps only those the viewer may see. */
export function recentPosts(sinceIso: string): Promise<MemberPostDoc[]> {
  return listRows<MemberPostRow>("memberPosts", [Query.greaterThanEqual("createdAt", sinceIso)]);
}
