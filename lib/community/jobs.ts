import "server-only";

import { moveAppwriteMediaToS3, type MediaMove } from "@/lib/admin/media";
import { settleChallenges } from "@/lib/community/challenges";
import { buildDueSessionPosts } from "@/lib/community/session-posts";

/** Old images copied from Appwrite to S3 per run (lib/admin/media.ts); a run stays well inside the request limit. */
const MEDIA_PER_RUN = 40;

type JobsResult = { sessionPostsBuilt: number; challengesSettled: number } & Partial<MediaMove> & { mediaError?: string };

/**
 * Scheduled work: posts and challenge progress are also computed when read, so this only makes them (and their
 * notifications) timely. With S3 on, it also moves a batch of old images off Appwrite (media* counts).
 */
export async function runCommunityJobs(now = Date.now()): Promise<JobsResult> {
  const result: JobsResult = { sessionPostsBuilt: await buildDueSessionPosts(undefined, now), challengesSettled: await settleChallenges() };
  try {
    const moved = await moveAppwriteMediaToS3(MEDIA_PER_RUN);
    if (moved) Object.assign(result, moved);
  } catch (error) {
    // Never fails the other jobs: the next run tries again.
    console.error("[media] Move to S3 could not run", { error: error instanceof Error ? error.name : "unknown" });
    Object.assign(result, { mediaCopied: 0, mediaRemaining: true, mediaError: error instanceof Error ? error.name : "unknown" });
  }
  return result;
}
