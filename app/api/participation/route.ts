import { getAccountParticipation, getParticipationControls } from "@/lib/participation";
import { auth } from "@/lib/auth";
import { jsonError, jsonOk, requireAuthUser } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const controls = new URL(request.url).searchParams.get("view") === "controls";
    // Every public page asks for card controls; a signed-out visitor gets an empty answer, not a 401 console error.
    if (controls && !(await auth())?.user.id) return jsonOk({ signedIn: false, rsvps: [], savedItems: [], memberships: [] });
    const user = await requireAuthUser();
    const load = controls ? getParticipationControls : getAccountParticipation;
    return jsonOk(await load(user.id));
  } catch (error) {
    return jsonError(error, "Participation could not be loaded");
  }
}
