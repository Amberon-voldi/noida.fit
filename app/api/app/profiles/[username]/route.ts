import { getPublicBadgesByUsername, getPublicProfileByUsername, toPublicProfileDto } from "@/lib/appwrite/profiles";
import { HttpError, jsonError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

/** A member's public .fit ID (noida.fit/@username) with the badges they've earned. Private and missing look alike. */
export async function GET(_request: Request, { params }: { params: Promise<{ username: string }> }) {
  try {
    const { username } = await params;
    const profile = await getPublicProfileByUsername(username);
    if (!profile) throw new HttpError(404, "PROFILE_NOT_FOUND", "Profile not found.");
    const badges = await getPublicBadgesByUsername(username).catch(() => []);
    return jsonOk({ profile: toPublicProfileDto(profile), badges });
  } catch (error) {
    return jsonError(error, "Profiles are temporarily unavailable.");
  }
}
