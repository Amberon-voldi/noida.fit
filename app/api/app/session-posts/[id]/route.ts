import { jsonOk } from "@/lib/http";
import { handle, optionalViewer } from "@/lib/community/api";
import { getSessionPost } from "@/lib/community/session-posts";

export const runtime = "nodejs";

/** A session's recap: who came (as this viewer may see them), totals, photos, kudos and comments. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => jsonOk({ post: await getSessionPost(await optionalViewer(), (await params).id) }), "This recap couldn’t be loaded.");
}
