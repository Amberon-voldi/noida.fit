import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMember, requireMemberMutation } from "@/lib/community/api";
import { requireFeature } from "@/lib/community/config";
import { getPrivacyZones, setPrivacyZones, zonesInputSchema } from "@/lib/community/settings";

export const runtime = "nodejs";

/** My privacy zones (only ever sent to me). */
export async function GET() {
  return handle(async () => {
    const viewer = await requireMember();
    requireFeature("activities");
    return jsonOk({ zones: await getPrivacyZones(viewer.id) });
  }, "Your privacy zones couldn’t be loaded.");
}

/** Replace my privacy zones (up to 3). Applies to past activities too: routes are trimmed when read. */
export async function PUT(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    requireFeature("activities");
    const input = await readInput(request, zonesInputSchema);
    return jsonOk({ zones: await setPrivacyZones(viewer.id, input) });
  }, "Your privacy zones couldn’t be saved.");
}
