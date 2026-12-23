import "server-only";

import { z } from "@/lib/zod";
import { getEventAnyStatus } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { clubOrganizerIds, organizerIdsOf } from "@/lib/services/organizers";
import { getEventRecord } from "@/lib/admin/content";
import { DAY, HOUR, isAdmin, MINUTE, paginate, parseInput, rateLimit, sortBy, type Page, type Viewer } from "@/lib/community/api";
import { getActivityRow, viewContext, visibleTo } from "@/lib/community/activities";
import { requireFeature } from "@/lib/community/config";
import { engagementFor, REACTIONS, reactionOf, type CommentRow, type KudosRow, type KudosState, type SubjectType } from "@/lib/community/hooks";
import { notify, notifyAfterResponse } from "@/lib/community/notify";
import { loadGraph, personRef, profileById, profilesByIds, type Graph, type PersonRef } from "@/lib/community/people";
import { getMemberPostRow, memberPostSubject } from "@/lib/community/member-posts";
import { getSessionPostRow } from "@/lib/community/session-posts";
import { isMinor, readSettings, resolveSettings } from "@/lib/community/settings";
import { createRow, deleteRow, getRow, keyId, listRows, Query, updateRow } from "@/lib/community/store";

/** `{subject}` in the routes: activities or session-posts. */
export function subjectTypeOf(segment: string): SubjectType {
  if (segment === "activities") return "activity";
  if (segment === "session-posts") return "session_post";
  if (segment === "posts") return "member_post";
  throw new HttpError(404, "NOT_FOUND", "That isn’t available.");
}

interface Subject { type: SubjectType; id: string; ownerId: string | null; title?: string; eventId?: string; communitySlug?: string }

const notFound = () => new HttpError(404, "NOT_FOUND", "That isn’t available.");

/** The subject as the viewer may see it (NOT_FOUND otherwise, so nothing leaks). */
async function subjectFor(viewer: Viewer | null, type: SubjectType, id: string, graph: Graph): Promise<Subject> {
  if (type === "activity") {
    const row = await getActivityRow(id);
    if (!row) throw notFound();
    const ctx = await viewContext(viewer?.id ?? null, [row.userId], graph);
    if (!visibleTo(ctx, row)) throw notFound();
    return { type, id: row.$id, ownerId: row.userId, title: row.title };
  }
  if (type === "member_post") {
    const post = await memberPostSubject(viewer, id, graph);
    if (!post) throw notFound();
    return { type, id: post.id, ownerId: post.ownerId, title: post.title };
  }
  const row = await getSessionPostRow(id);
  if (!row) throw notFound();
  return { type, id: row.$id, ownerId: null, eventId: row.eventId, communitySlug: row.communitySlug };
}

async function kudosState(type: SubjectType, id: string, graph: Graph): Promise<KudosState> {
  return (await engagementFor(type, [{ $id: id }], graph)).get(id)!.kudos;
}

// ---- Kudos ----

const kudosId = (type: SubjectType, subjectId: string, userId: string) => keyId("kd_", type, subjectId, userId);

export const kudosSchema = z.object({ reaction: z.enum(REACTIONS).optional() }).strict();

/** Give kudos as a reaction (fire unless told); giving again with another reaction changes it. Idempotent. */
export async function giveKudos(viewer: Viewer, type: SubjectType, id: string, value: unknown = {}): Promise<{ kudos: KudosState }> {
  requireFeature("posts");
  const reaction = parseInput(kudosSchema, value ?? {}).reaction ?? "fire";
  const graph = await loadGraph(viewer.id);
  const subject = await subjectFor(viewer, type, id, graph);
  if (subject.ownerId === viewer.id) throw new HttpError(400, "OWN_ACTIVITY", type === "member_post" ? "You can’t give kudos to your own post." : "You can’t give kudos to your own activity.");
  const rowId = kudosId(type, subject.id, viewer.id);
  const existing = await getRow<KudosRow>("kudos", rowId);
  if (existing && reactionOf(existing) !== reaction) {
    rateLimit("kudos", viewer.id, 300, HOUR);
    await updateRow<KudosRow>("kudos", rowId, { reaction });
  } else if (!existing) {
    rateLimit("kudos", viewer.id, 300, HOUR);
    // Fire is the default: rows only name another reaction, so they read the same before and after reactions.
    const { created } = await createRow<KudosRow>("kudos", rowId, { subjectType: type, subjectId: subject.id, userId: viewer.id, ownerId: subject.ownerId ?? "", createdAt: new Date().toISOString(), ...(reaction !== "fire" ? { reaction } : {}) });
    if (created && subject.ownerId) { const ownerId = subject.ownerId; await notifyAfterResponse(() => notify(ownerId, "kudos", viewer.id, { subject: { type, id: subject.id, title: subject.title }, groupKey: `kudos:${type}:${subject.id}` })); }
  }
  return { kudos: await kudosState(type, subject.id, graph) };
}

export async function removeKudos(viewer: Viewer, type: SubjectType, id: string): Promise<{ kudos: KudosState }> {
  requireFeature("posts");
  const graph = await loadGraph(viewer.id);
  const subject = await subjectFor(viewer, type, id, graph);
  await deleteRow("kudos", kudosId(type, subject.id, viewer.id));
  return { kudos: await kudosState(type, subject.id, graph) };
}

export async function listKudos(viewer: Viewer | null, type: SubjectType, id: string, cursor: string | null, limit: number): Promise<Page<PersonRef>> {
  requireFeature("posts");
  const graph = await loadGraph(viewer?.id ?? null);
  const subject = await subjectFor(viewer, type, id, graph);
  const rows = (await listRows<KudosRow>("kudos", [Query.equal("subjectType", type), Query.equal("subjectId", subject.id)])).filter(row => !graph.blocked.has(row.userId));
  const page = paginate(sortBy(rows, row => row.createdAt, row => row.$id), row => row.createdAt, row => row.$id, cursor, limit);
  const profiles = await profilesByIds(page.items.map(row => row.userId));
  return { items: page.items.flatMap(row => profiles.get(row.userId) ? [personRef(profiles.get(row.userId)!)] : []), nextCursor: page.nextCursor };
}

// ---- Comments ----

export interface Comment { id: string; author: PersonRef; body: string; createdAt: string; mine: boolean; canDelete: boolean }

export const commentSchema = z.object({
  body: z.string().trim().min(1, "Write something").max(500, "At most 500 characters"),
  clientId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
}).strict();

/** The club's organizers and the session's own organizers moderate a session post's comments. */
async function postModerators(subject: Subject): Promise<string[]> {
  if (!subject.eventId) return [];
  const [club, stored] = await Promise.all([clubOrganizerIds(subject.communitySlug), getEventRecord(subject.eventId).catch(() => null)]);
  return [...club, ...(stored ? organizerIdsOf(stored.record) : [])];
}

async function canDeleteIn(viewer: Viewer | null, subject: Subject): Promise<(comment: CommentRow) => boolean> {
  if (!viewer) return () => false;
  const moderator = isAdmin(viewer) || subject.ownerId === viewer.id || (subject.type === "session_post" && (await postModerators(subject)).includes(viewer.id));
  return comment => moderator || comment.authorId === viewer.id;
}

const commentCount = async (type: SubjectType, id: string, graph: Graph) => (await engagementFor(type, [{ $id: id }], graph)).get(id)!.commentsCount;

export async function listComments(viewer: Viewer | null, type: SubjectType, id: string, cursor: string | null, limit: number): Promise<Page<Comment>> {
  requireFeature("posts");
  const graph = await loadGraph(viewer?.id ?? null);
  const subject = await subjectFor(viewer, type, id, graph);
  const rows = (await listRows<CommentRow>("comments", [Query.equal("subjectType", type), Query.equal("subjectId", subject.id)]))
    .filter(row => !row.hidden && !graph.blocked.has(row.authorId));
  const page = paginate(sortBy(rows, row => row.createdAt, row => row.$id, "asc"), row => row.createdAt, row => row.$id, cursor, limit, "asc");
  const [profiles, canDelete] = await Promise.all([profilesByIds(page.items.map(row => row.authorId)), canDeleteIn(viewer, subject)]);
  return {
    items: page.items.flatMap(row => profiles.get(row.authorId) ? [{ id: row.$id, author: personRef(profiles.get(row.authorId)!), body: row.body, createdAt: row.createdAt, mine: row.authorId === viewer?.id, canDelete: canDelete(row) }] : []),
    nextCursor: page.nextCursor,
  };
}

/** The server's word list (COMMENT_BLOCKED_WORDS, comma-separated, adds to it) and link filter. */
const DEFAULT_BLOCKED = ["viagra", "casino", "crypto giveaway", "whatsapp me", "earn money fast"];
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|in|io|co|xyz|ly|me|app|link|info|biz)\b/i;

export function moderate(body: string, accountAgeMs: number): string | null {
  const words = [...DEFAULT_BLOCKED, ...(process.env.COMMENT_BLOCKED_WORDS ?? "").split(",")].map(word => word.trim().toLowerCase()).filter(Boolean);
  const lower = body.toLowerCase();
  if (words.some(word => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(lower))) return "This comment has words we don’t allow. Please rephrase it.";
  if (accountAgeMs < 7 * DAY && URL_PATTERN.test(body)) return "New accounts can’t post links yet. Try again without the link.";
  return null;
}

export async function postComment(viewer: Viewer, type: SubjectType, id: string, value: unknown): Promise<{ comment: Comment; commentsCount: number }> {
  requireFeature("posts");
  const input = parseInput(commentSchema, value);
  const graph = await loadGraph(viewer.id);
  const subject = await subjectFor(viewer, type, id, graph);
  const rowId = keyId("cm_", viewer.id, input.clientId);
  const existing = await getRow<CommentRow>("comments", rowId);
  if (!existing) {
    const mySettings = await readSettings(viewer.id);
    if (mySettings.commentBanUntil && Date.parse(mySettings.commentBanUntil) > Date.now()) throw new HttpError(403, "COMMENTS_CLOSED", "You can’t comment for a while after reports on your comments.");
    if (subject.ownerId && subject.ownerId !== viewer.id) {
      const [ownerSettings, owner] = await Promise.all([readSettings(subject.ownerId), profileById(subject.ownerId)]);
      const from = isMinor(ownerSettings) ? "followers" : resolveSettings(ownerSettings, owner?.visibility).commentsFrom;
      if (from === "nobody" || (from === "followers" && !graph.following.has(subject.ownerId))) throw new HttpError(403, "COMMENTS_CLOSED", "Comments are closed here.");
    }
    rateLimit("comment", viewer.id, 10, MINUTE);
    const me = await profileById(viewer.id);
    const reason = moderate(input.body, Date.now() - Date.parse(me?.memberSince ?? new Date().toISOString()));
    if (reason) throw new HttpError(422, "COMMENT_BLOCKED", reason);
    const { row, created } = await createRow<CommentRow>("comments", rowId, { subjectType: type, subjectId: subject.id, authorId: viewer.id, body: input.body, clientId: input.clientId, createdAt: new Date().toISOString(), hidden: false });
    if (created) {
      const subjectRef = { type, id: subject.id, title: subject.title };
      const ownerId = subject.ownerId;
      // The owner and earlier commenters hear about it after the reply has gone: up to 21 notifications, each with
      // its own lookups and push, would otherwise hold the comment for seconds.
      await notifyAfterResponse(async () => {
        if (ownerId) await notify(ownerId, "comment", viewer.id, { subject: subjectRef, commentPreview: input.body });
        const earlier = await listRows<CommentRow>("comments", [Query.equal("subjectType", type), Query.equal("subjectId", subject.id)]).catch(() => []);
        const others = [...new Set(earlier.map(item => item.authorId))].filter(author => author !== viewer.id && author !== ownerId).slice(0, 20);
        await Promise.all(others.map(author => notify(author, "comment_reply", viewer.id, { subject: subjectRef, commentPreview: input.body })));
      });
    }
    return shapeOne(viewer, subject, row, graph);
  }
  if (existing.subjectId !== subject.id) throw new HttpError(409, "VALIDATION", "That clientId was already used for another comment.", undefined, { fields: { clientId: "Already used" } });
  return shapeOne(viewer, subject, existing, graph);
}

async function shapeOne(viewer: Viewer, subject: Subject, row: CommentRow & { $id: string }, graph: Graph) {
  const [me, canDelete, commentsCount] = await Promise.all([profileById(viewer.id), canDeleteIn(viewer, subject), commentCount(subject.type, subject.id, graph)]);
  return { comment: { id: row.$id, author: personRef(me!), body: row.body, createdAt: row.createdAt, mine: true, canDelete: canDelete(row) }, commentsCount };
}

export async function deleteComment(viewer: Viewer, id: string): Promise<{ deleted: true; commentsCount: number }> {
  requireFeature("posts");
  const row = /^cm_[A-Za-z0-9]{8,33}$/.test(id) ? await getRow<CommentRow>("comments", id) : null;
  if (!row) throw new HttpError(404, "NOT_FOUND", "That comment isn’t there any more.");
  const graph = await loadGraph(viewer.id);
  const subject: Subject = row.subjectType === "activity"
    ? { type: "activity", id: row.subjectId, ownerId: (await getActivityRow(row.subjectId))?.userId ?? null }
    : row.subjectType === "member_post"
    ? { type: "member_post", id: row.subjectId, ownerId: (await getMemberPostRow(row.subjectId))?.userId ?? null }
    : await getSessionPostRow(row.subjectId).then(post => ({ type: "session_post" as const, id: row.subjectId, ownerId: null, eventId: post?.eventId, communitySlug: post?.communitySlug }));
  if (!(await canDeleteIn(viewer, subject))(row)) throw new HttpError(403, "FORBIDDEN", "You can’t delete this comment.");
  await deleteRow("comments", row.$id);
  return { deleted: true, commentsCount: await commentCount(subject.type, subject.id, graph) };
}

/** 3 different members reporting a comment hide it until an admin reviews it. */
export async function hideIfReported(commentId: string, reporters: number): Promise<void> {
  if (reporters >= 3) await updateRow<CommentRow>("comments", commentId, { hidden: true });
}

/** What a reported comment or session post looked like to the reporter (null when they can't see it). */
export async function commentSnapshot(viewer: Viewer, id: string) {
  const row = /^cm_[A-Za-z0-9]{8,33}$/.test(id) ? await getRow<CommentRow>("comments", id) : null;
  if (!row) return null;
  const graph = await loadGraph(viewer.id);
  await subjectFor(viewer, row.subjectType, row.subjectId, graph).catch(() => { throw notFound(); });
  if (graph.blocked.has(row.authorId)) return null;
  return { ownerId: row.authorId, snapshot: { body: row.body, subjectType: row.subjectType, subjectId: row.subjectId, createdAt: row.createdAt } };
}

export async function sessionPostSnapshot(_viewer: Viewer, id: string) {
  const row = await getSessionPostRow(id);
  if (!row) return null;
  const event = await getEventAnyStatus(row.eventId).catch(() => undefined);
  return { snapshot: { eventId: row.eventId, eventTitle: event?.title, club: row.communitySlug } };
}
