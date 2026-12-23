import "server-only";

import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { usernameSchema } from "@/components/auth/validation";
import { isTableConfigured } from "@/lib/community/config";
import { getRow, keyId, listRows } from "@/lib/community/store";
import type { Visibility } from "@/lib/community/settings";

export interface PersonRef { username: string; displayName: string; avatarUrl?: string; fitnessId: string }

export interface ProfileRow {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  fitnessId: string;
  visibility: "public" | "private";
  showActivity: boolean;
  showCommunities: boolean;
  notifications: boolean;
  memberSince?: string;
}

const toProfile = (row: ProfileRow & { $id: string }): ProfileRow => ({
  userId: row.userId || row.$id, username: row.username, displayName: row.displayName, avatarUrl: row.avatarUrl || undefined,
  fitnessId: row.fitnessId, visibility: row.visibility === "public" ? "public" : "private", showActivity: row.showActivity === true,
  showCommunities: row.showCommunities === true, notifications: row.notifications === true, memberSince: row.memberSince,
});

export function personRef(profile: ProfileRow): PersonRef {
  return { username: profile.username, displayName: profile.displayName, ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}), fitnessId: profile.fitnessId };
}

export async function profilesByIds(userIds: string[]): Promise<Map<string, ProfileRow>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const out = new Map<string, ProfileRow>();
  for (let index = 0; index < ids.length; index += 100) {
    const rows = await listAppwriteDocuments<ProfileRow>(appwriteCollections.profiles, [Query.equal("$id", ids.slice(index, index + 100))]);
    for (const row of rows) out.set(row.$id, toProfile(row));
  }
  return out;
}

export async function profileById(userId: string): Promise<ProfileRow | null> {
  return (await profilesByIds([userId])).get(userId) ?? null;
}

/** Any member's profile by username, private or public: callers apply the privacy rules. */
export async function profileByUsername(username: string): Promise<ProfileRow | null> {
  const parsed = usernameSchema.safeParse(username.replace(/^@/, ""));
  if (!parsed.success) return null;
  const [row] = await listAppwriteDocuments<ProfileRow>(appwriteCollections.profiles, [Query.equal("username", parsed.data), Query.limit(1)]);
  return row ? toProfile(row) : null;
}

// ---- The viewer's graph: follows and blocks ----

export interface FollowRow { followerId: string; followeeId: string; status: "following" | "requested"; createdAt: string }
export interface BlockRow { blockerId: string; blockedId: string; createdAt: string }

export interface Graph {
  viewerId: string | null;
  /** People the viewer follows (approved). */
  following: Set<string>;
  /** People the viewer asked to follow, not yet approved. */
  requested: Set<string>;
  /** The viewer's approved followers. */
  followers: Set<string>;
  /** People asking to follow the viewer, not yet answered. */
  requestsIn: Set<string>;
  /** Blocks either way. */
  blocked: Set<string>;
}

/** Follow and block rows are stored under IDs made from the two people, so one pair can be read directly. */
export const followId = (followerId: string, followeeId: string) => keyId("fl_", followerId, followeeId);
export const blockId = (blockerId: string, blockedId: string) => keyId("bl_", blockerId, blockedId);

export const emptyGraph = (viewerId: string | null = null): Graph => ({ viewerId, following: new Set(), requested: new Set(), followers: new Set(), requestsIn: new Set(), blocked: new Set() });

/** Before the social tables exist, nobody follows or blocks anyone. */
export async function loadGraph(viewerId: string | null): Promise<Graph> {
  const graph = emptyGraph(viewerId);
  if (!viewerId) return graph;
  const [outgoing, incoming, blocking, blockedBy] = await Promise.all([
    isTableConfigured("follows") ? listRows<FollowRow>("follows", [Query.equal("followerId", viewerId)]) : [],
    isTableConfigured("follows") ? listRows<FollowRow>("follows", [Query.equal("followeeId", viewerId)]) : [],
    isTableConfigured("blocks") ? listRows<BlockRow>("blocks", [Query.equal("blockerId", viewerId)]) : [],
    isTableConfigured("blocks") ? listRows<BlockRow>("blocks", [Query.equal("blockedId", viewerId)]) : [],
  ]);
  for (const row of outgoing) (row.status === "following" ? graph.following : graph.requested).add(row.followeeId);
  for (const row of incoming) (row.status === "following" ? graph.followers : graph.requestsIn).add(row.followerId);
  for (const row of blocking) graph.blocked.add(row.blockedId);
  for (const row of blockedBy) graph.blocked.add(row.blockerId);
  return graph;
}

/** Whether the viewer may see this person's activities, badges and session-post appearances at all. */
export function canSeePerson(graph: Graph, owner: Pick<ProfileRow, "userId" | "visibility">): boolean {
  if (graph.viewerId === owner.userId) return true;
  if (graph.blocked.has(owner.userId)) return false;
  // A private profile: only approved followers.
  if (owner.visibility !== "public") return graph.following.has(owner.userId);
  return true;
}

/** Minors' activities are at most "followers". */
export function effectiveVisibility(visibility: Visibility, minor: boolean): Visibility {
  return minor && visibility === "everyone" ? "followers" : visibility;
}

export function canSeeActivity(graph: Graph, activity: { userId: string; visibility: Visibility }, owner: Pick<ProfileRow, "userId" | "visibility">, minor = false): boolean {
  if (graph.viewerId === activity.userId) return true;
  if (!canSeePerson(graph, owner)) return false;
  const visibility = effectiveVisibility(activity.visibility, minor);
  if (visibility === "everyone") return true;
  if (visibility === "followers") return graph.following.has(activity.userId);
  return false;
}

/**
 * The viewer's graph as far as one other person goes: whether they follow, have asked, or are blocked, either way.
 * Four direct reads by ID, in parallel, instead of every follow and block row the viewer has. Use it where only
 * `otherId` is looked up in the result; anyone else reads as a stranger.
 */
export async function loadPair(viewerId: string | null, otherId: string): Promise<Graph> {
  const graph = emptyGraph(viewerId);
  if (!viewerId || viewerId === otherId) return graph;
  const follows = isTableConfigured("follows");
  const blocks = isTableConfigured("blocks");
  const [outgoing, incoming, blocking, blockedBy] = await Promise.all([
    follows ? getRow<FollowRow>("follows", followId(viewerId, otherId)) : null,
    follows ? getRow<FollowRow>("follows", followId(otherId, viewerId)) : null,
    blocks ? getRow<BlockRow>("blocks", blockId(viewerId, otherId)) : null,
    blocks ? getRow<BlockRow>("blocks", blockId(otherId, viewerId)) : null,
  ]);
  if (outgoing) (outgoing.status === "following" ? graph.following : graph.requested).add(otherId);
  if (incoming) (incoming.status === "following" ? graph.followers : graph.requestsIn).add(otherId);
  if (blocking || blockedBy) graph.blocked.add(otherId);
  return graph;
}
