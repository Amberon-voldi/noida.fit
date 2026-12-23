import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, readInput, requireMemberMutation } from "@/lib/community/api";
import { deleteActivity, getActivity, updateActivity } from "@/lib/community/activities";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** One activity, as this viewer may see it (others' routes trimmed by privacy zones). */
export async function GET(_request: Request, { params }: Context) {
  return handle(async () => {
    const { id } = await params;
    return jsonOk({ activity: await getActivity(await optionalViewer(), id) });
  }, "This activity couldn’t be loaded.");
}

/** The owner edits the title, visibility, sport or session link. */
export async function PATCH(request: Request, { params }: Context) {
  return handle(async () => {
    const { id } = await params;
    const viewer = await requireMemberMutation(request);
    const body = await readInput(request, z.unknown());
    return jsonOk({ activity: await updateActivity(viewer, id, body) });
  }, "Your change couldn’t be saved.");
}

/** The owner deletes it: route, stats, kudos and comments. */
export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => {
    const { id } = await params;
    const viewer = await requireMemberMutation(request);
    return jsonOk(await deleteActivity(viewer, id));
  }, "This activity couldn’t be deleted.");
}
