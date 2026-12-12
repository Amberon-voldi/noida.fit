import { jsonOk } from "@/lib/http";
import { handle, pageParams, requireMember } from "@/lib/community/api";
import { listFollowRequests } from "@/lib/community/social";

export const runtime = "nodejs";

/** People asking to follow me. */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listFollowRequests(viewer, cursor, limit));
  }, "Your follow requests couldn’t be loaded.");
}
