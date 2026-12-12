import "server-only";

import { buildDueSessionPosts } from "@/lib/community/session-posts";

/** Scheduled work: posts are also built lazily when read, so this only makes them (and their notifications) timely. */
export async function runCommunityJobs(now = Date.now()): Promise<{ sessionPostsBuilt: number }> {
  return { sessionPostsBuilt: await buildDueSessionPosts(undefined, now) };
}
