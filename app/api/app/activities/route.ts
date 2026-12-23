import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, pageParams, readInput, requireMember, requireMemberMutation } from "@/lib/community/api";
import { listMyActivities, MAX_UPLOAD_BYTES, uploadActivity } from "@/lib/community/activities";
import { requireFeature } from "@/lib/community/config";

export const runtime = "nodejs";

/** Upload a recorded activity (idempotent on clientId): 201 when new, 200 with the stored copy on a replay. */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    requireFeature("activities");
    const body = await readInput(request, z.unknown(), MAX_UPLOAD_BYTES);
    const result = await uploadActivity(viewer, body);
    return jsonOk(result, result.created ? 201 : 200);
  }, "Your activity couldn’t be uploaded. It’s saved on your phone; we’ll try again.");
}

/** My activities, newest first. */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listMyActivities(viewer, cursor, limit));
  }, "Your activities couldn’t be loaded. Pull to refresh.");
}
