import { jsonOk } from "@/lib/http";
import { handle, optionalViewer } from "@/lib/community/api";
import { getEventSessionPost } from "@/lib/community/session-posts";

export const runtime = "nodejs";

/** The session's recap, or null before it's built (an hour after the end, once someone checked in). */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return handle(async () => jsonOk({ post: await getEventSessionPost(await optionalViewer(), (await params).slug) }), "This recap couldn’t be loaded.");
}
