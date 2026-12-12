import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMember, requireMemberMutation } from "@/lib/community/api";
import { requireFeature } from "@/lib/community/config";
import { profileById } from "@/lib/community/people";
import { readSettings, resolveSettings, settingsPatchSchema, updateSettings } from "@/lib/community/settings";

export const runtime = "nodejs";

/** My community settings: default activity visibility, activity sync, session posts, suggestions, comments, notifications. */
export async function GET() {
  return handle(async () => {
    const viewer = await requireMember();
    requireFeature("activities");
    const [stored, profile] = await Promise.all([readSettings(viewer.id), profileById(viewer.id)]);
    return jsonOk({ settings: resolveSettings(stored, profile?.visibility) });
  }, "Your settings couldn’t be loaded.");
}

/** Change any of them; the rest stay as they are. */
export async function PATCH(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    requireFeature("activities");
    const patch = await readInput(request, settingsPatchSchema);
    const profile = await profileById(viewer.id);
    return jsonOk({ settings: await updateSettings(viewer.id, patch, profile?.visibility) });
  }, "Your settings couldn’t be saved.");
}
