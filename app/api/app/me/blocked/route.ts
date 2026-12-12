import { jsonOk } from "@/lib/http";
import { handle, pageParams, requireMember } from "@/lib/community/api";
import { listBlocked } from "@/lib/community/social";

export const runtime = "nodejs";

/** People I've blocked. */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listBlocked(viewer, cursor, limit));
  }, "Your blocked list couldn’t be loaded.");
}
