import { getPublicBadgesByUsername, getPublicProfileByUsername, toPublicProfileDto } from "@/lib/appwrite/profiles";
import { optionalViewer } from "@/lib/community/api";
import { profileByUsername } from "@/lib/community/people";
import { isBlockedBetween, profileSocial } from "@/lib/community/social";
import { HttpError, jsonError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

/**
 * A member's public .fit ID (noida.fit/@username) with the badges they've earned. Private and missing look alike,
 * and so do people who have blocked the viewer or been blocked by them. With people-following switched on it adds
 * followState, followsYou, requestedYou and the follower counts. A private profile is a 404 to visitors who aren't
 * signed in; members get only its name and photo (`private: true`), to ask to follow it.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ username: string }> }) {
  try {
    const { username } = await params;
    const profile = await getPublicProfileByUsername(username);
    const viewer = await optionalViewer().catch(() => null);
    if (!profile) {
      // A private profile: signed-in members get its name and photo, to ask to follow (or answer its request).
      const owner = viewer ? await profileByUsername(username).catch(() => null) : null;
      if (!viewer || !owner || owner.userId === viewer.id || await isBlockedBetween(viewer.id, owner.userId).catch(() => true)) throw new HttpError(404, "PROFILE_NOT_FOUND", "Profile not found.");
      const social = await profileSocial(viewer.id, owner.userId).catch(() => null);
      return jsonOk({ profile: { username: owner.username, displayName: owner.displayName, ...(owner.avatarUrl ? { avatarUrl: owner.avatarUrl } : {}), fitnessId: owner.fitnessId, private: true, ...(social ?? {}) }, badges: [] });
    }
    const owner = await profileByUsername(profile.slug).catch(() => null);
    if (owner && viewer && await isBlockedBetween(viewer.id, owner.userId).catch(() => false)) throw new HttpError(404, "PROFILE_NOT_FOUND", "Profile not found.");
    const social = owner ? await profileSocial(viewer?.id ?? null, owner.userId).catch(() => null) : null;
    const badges = await getPublicBadgesByUsername(username).catch(() => []);
    return jsonOk({ profile: { ...toPublicProfileDto(profile), ...(social ?? {}) }, badges });
  } catch (error) {
    return jsonError(error, "Profiles are temporarily unavailable.");
  }
}
