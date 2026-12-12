import { jsonOk } from "@/lib/http";
import { handle, pageParams, requireMember } from "@/lib/community/api";
import { getFeed } from "@/lib/community/feed";

export const runtime = "nodejs";

/** The member's home feed, newest first (privacy filters applied at read time). */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const { cursor, limit } = pageParams(request);
    return jsonOk(await getFeed(viewer, cursor, limit));
  }, "Your feed couldn’t be loaded.");
}
