import "server-only";

import { settleChallenges } from "@/lib/community/challenges";
import { buildDueSessionPosts } from "@/lib/community/session-posts";

/** Scheduled work: posts and challenge progress are also computed when read, so this only makes them (and their notifications) timely. */
export async function runCommunityJobs(now = Date.now()): Promise<{ sessionPostsBuilt: number; challengesSettled: number }> {
  return { sessionPostsBuilt: await buildDueSessionPosts(undefined, now), challengesSettled: await settleChallenges() };
}
