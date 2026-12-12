import { getPublicBadgesByUsername, getPublicProfileByUsername, toPublicProfileDto } from "@/lib/appwrite/profiles";
import { optionalViewer } from "@/lib/community/api";
import { profileByUsername } from "@/lib/community/people";
import { isBlockedBetween, profileSocial } from "@/lib/community/social";
import { HttpError, jsonError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

/**
 * A member's public .fit ID (noida.fit/@username) with the badges they've earned. Private and missing look alike,
 * and so do people who have blocked the viewer or been blocked by them. With people-following switched on it adds
 * followState, followsYou and the follower counts.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ username: string }> }) {
  try {
    const { username } = await params;
    const profile = await getPublicProfileByUsername(username);
    if (!profile) throw new HttpError(404, "PROFILE_NOT_FOUND", "Profile not found.");
    const viewer = await optionalViewer().catch(() => null);
    const owner = await profileByUsername(profile.slug).catch(() => null);
    if (owner && viewer && await isBlockedBetween(viewer.id, owner.userId).catch(() => false)) throw new HttpError(404, "PROFILE_NOT_FOUND", "Profile not found.");
    const social = owner ? await profileSocial(viewer?.id ?? null, owner.userId).catch(() => null) : null;
    const badges = await getPublicBadgesByUsername(username).catch(() => []);
    return jsonOk({ profile: { ...toPublicProfileDto(profile), ...(social ?? {}) }, badges });
  } catch (error) {
    return jsonError(error, "Profiles are temporarily unavailable.");
  }
}
