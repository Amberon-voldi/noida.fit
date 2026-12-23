import { NextRequest } from "next/server";
import { ZodError } from "@/lib/zod";
import { z } from "@/lib/zod";
import { getCurrentAppwriteUser, getSessionSecret } from "@/lib/appwrite/server";
import { publicDisplayPrefs, setPublicDisplayPrefs } from "@/lib/appwrite/auth";
import { forgetLeaderboardMember } from "@/lib/leaderboard";
import { ensureProfileForUser, profileSettings, updateProfileForUser, UsernameConflictError } from "@/lib/appwrite/profiles";
import { guardMutation, isSameOrigin } from "@/app/api/auth/_security";
import { profileSettingsSchema } from "@/components/auth/validation";
import { EMAIL_UNVERIFIED_MESSAGE, HttpError, jsonError, jsonOk, readJson } from "@/lib/http";

export async function GET() {
  try {
    const user = await getCurrentAppwriteUser();
    if (!user) throw new HttpError(401, "AUTH_REQUIRED", "Sign in required.");
    const settings = profileSettings(await ensureProfileForUser(user));
    return jsonOk({ settings, display: publicDisplayPrefs(user.prefs) });
  } catch (error) {
    return jsonError(error, "Your settings are temporarily unavailable.");
  }
}

/** Profile settings (profile row) and the optional public displays (account prefs), saved together. */
const patchSchema = profileSettingsSchema.partial().extend({ showGoing: z.boolean().optional(), showLeaderboard: z.boolean().optional() }).strict();

export async function PATCH(request: NextRequest) {
  if (!isSameOrigin(request)) return jsonError(new HttpError(403, "ORIGIN_MISMATCH", "Request origin could not be verified."));
  try {
    const user = await getCurrentAppwriteUser();
    if (!user) throw new HttpError(401, "AUTH_REQUIRED", "Sign in required.");
    const rejected = guardMutation(request, "profile-settings", user.$id);
    if (rejected) return rejected;
    const { showGoing, showLeaderboard, ...updates } = await readJson(request, patchSchema);
    // A public .fit ID is a claim about a real member; it needs a verified email. Going private never does.
    if (updates.visibility === "public" && !user.emailVerification) throw new HttpError(403, "EMAIL_UNVERIFIED", EMAIL_UNVERIFIED_MESSAGE);
    const settings = Object.keys(updates).length ? await updateProfileForUser(user, updates) : profileSettings(await ensureProfileForUser(user));
    let display = publicDisplayPrefs(user.prefs);
    if (showGoing !== undefined || showLeaderboard !== undefined) {
      const secret = await getSessionSecret();
      if (!secret) throw new HttpError(401, "AUTH_REQUIRED", "Sign in required.");
      display = await setPublicDisplayPrefs(secret, { showGoing, showLeaderboard });
      forgetLeaderboardMember(user.$id);
    }
    return jsonOk({ settings, display });
  } catch (error) {
    if (error instanceof UsernameConflictError) return jsonError(new HttpError(409, "USERNAME_TAKEN", error.message));
    if (error instanceof ZodError) return jsonError(new HttpError(400, "INVALID_INPUT", "Check your settings. Usernames need 3–40 characters, start and end with a letter or number, and may contain dots, hyphens or underscores."));
    return jsonError(error, "Unable to save settings right now. Please retry.");
  }
}
