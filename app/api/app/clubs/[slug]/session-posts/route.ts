import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams } from "@/lib/community/api";
import { listClubSessionPosts } from "@/lib/community/session-posts";

export const runtime = "nodejs";

/** A club's session recaps, newest first. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listClubSessionPosts(await optionalViewer(), (await params).slug, cursor, limit));
  }, "This club’s recaps couldn’t be loaded.");
}
