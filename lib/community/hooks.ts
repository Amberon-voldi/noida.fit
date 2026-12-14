import "server-only";

import { isTableConfigured } from "@/lib/community/config";
import { personRef, profilesByIds, type Graph, type PersonRef } from "@/lib/community/people";
import { deleteRow, listRows, listRowsIn, Query } from "@/lib/community/store";

/** Kudos come as one of three reactions; rows from before reactions count as fire. */
export const REACTIONS = ["fire", "strong", "clap"] as const;
export type Reaction = (typeof REACTIONS)[number];
export interface KudosState {
  count: number; mine: boolean; recent: PersonRef[];
  /** How many of each reaction (they add up to count). */
  reactions: Record<Reaction, number>;
  /** The viewer's own reaction, or null. */
  myReaction: Reaction | null;
}
export interface Engagement { kudos: KudosState; commentsCount: number; sessionPostId?: string }

export type SubjectType = "activity" | "session_post" | "member_post";
export interface KudosRow { subjectType: SubjectType; subjectId: string; userId: string; ownerId: string; createdAt: string; reaction?: Reaction | null }
export const reactionOf = (row: Pick<KudosRow, "reaction">): Reaction => row.reaction && (REACTIONS as readonly string[]).includes(row.reaction) ? row.reaction : "fire";
const noReactions = (): Record<Reaction, number> => ({ fire: 0, strong: 0, clap: 0 });
/** No kudos yet. */
export const emptyKudos = (): KudosState => ({ count: 0, mine: false, recent: [], reactions: noReactions(), myReaction: null });
export interface CommentRow {
  subjectType: SubjectType; subjectId: string; authorId: string; body: string; clientId: string; createdAt: string;
  /** Hidden after 3 different members report it, until an admin reviews it. */
  hidden?: boolean;
}

/** Kudos and comment counts, the viewer's kudos and up to 3 recent givers (people the viewer follows first), per subject. */
export async function engagementFor(type: SubjectType, rows: { $id: string; eventId?: string | null }[], graph: Graph): Promise<Map<string, Engagement>> {
  const out = new Map<string, Engagement>(rows.map(row => [row.$id, { kudos: emptyKudos(), commentsCount: 0 }]));
  if (!rows.length) return out;
  const ids = rows.map(row => row.$id);
  const [kudos, comments] = await Promise.all([
    isTableConfigured("kudos") ? listRowsIn<KudosRow>("kudos", "subjectId", ids, [Query.equal("subjectType", type)]) : [],
    isTableConfigured("comments") ? listRowsIn<CommentRow>("comments", "subjectId", ids, [Query.equal("subjectType", type)]) : [],
  ]);
  const recentIds = new Map<string, string[]>();
  for (const id of ids) {
    const givers = kudos.filter(row => row.subjectId === id && !graph.blocked.has(row.userId))
      .sort((a, b) => Number(graph.following.has(b.userId)) - Number(graph.following.has(a.userId)) || b.createdAt.localeCompare(a.createdAt));
    recentIds.set(id, givers.slice(0, 3).map(row => row.userId));
    const entry = out.get(id)!;
    entry.kudos.count = givers.length;
    const mine = givers.find(row => row.userId === graph.viewerId);
    entry.kudos.mine = Boolean(mine);
    entry.kudos.myReaction = mine ? reactionOf(mine) : null;
    for (const row of givers) entry.kudos.reactions[reactionOf(row)] += 1;
    entry.commentsCount = comments.filter(row => row.subjectId === id && !row.hidden && !graph.blocked.has(row.authorId)).length;
  }
  const profiles = await profilesByIds([...recentIds.values()].flat());
  for (const [id, userIds] of recentIds) out.get(id)!.kudos.recent = userIds.flatMap(userId => profiles.get(userId) ? [personRef(profiles.get(userId)!)] : []);
  if (type === "activity") {
    const eventIds = rows.flatMap(row => row.eventId ? [row.eventId] : []);
    if (eventIds.length) {
      const { postsForEvents } = await import("@/lib/community/session-posts");
      const posts = await postsForEvents(eventIds);
      for (const row of rows) if (row.eventId && posts.has(row.eventId)) out.get(row.$id)!.sessionPostId = posts.get(row.eventId);
    }
  }
  return out;
}

/** After an activity is created or edited (`before` is null on create). Session posts read linked activities live. */
export async function onActivityChanged(_row: { $id: string }, _before: { $id: string } | null): Promise<void> {
  void _row; void _before;
}

/** After an activity is deleted: its kudos and comments go with it. */
export async function onActivityDeleted(row: { $id: string }): Promise<void> {
  for (const table of ["kudos", "comments"] as const) {
    if (!isTableConfigured(table)) continue;
    const rows = await listRows(table, [Query.equal("subjectType", "activity"), Query.equal("subjectId", row.$id)]);
    for (const item of rows) await deleteRow(table, item.$id);
  }
}
