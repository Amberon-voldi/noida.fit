import "server-only";

import type { Graph, PersonRef } from "@/lib/community/people";

export interface KudosState { count: number; mine: boolean; recent: PersonRef[] }
export interface Engagement { kudos: KudosState; commentsCount: number; sessionPostId?: string }

/** Kudos, comments and the session post for each subject (filled in once those tables exist). */
export async function engagementFor(_type: "activity" | "session_post", rows: { $id: string }[], _graph: Graph): Promise<Map<string, Engagement>> {
  void _type; void _graph;
  return new Map(rows.map(row => [row.$id, { kudos: { count: 0, mine: false, recent: [] }, commentsCount: 0 }]));
}

/** After an activity is created or edited (`before` is null on create). */
export async function onActivityChanged(_row: { $id: string }, _before: { $id: string } | null): Promise<void> {
  void _row; void _before;
}

/** After an activity is deleted: its kudos and comments go with it. */
export async function onActivityDeleted(_row: { $id: string }): Promise<void> {
  void _row;
}
