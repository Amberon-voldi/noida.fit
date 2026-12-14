import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams } from "@/lib/community/api";
import { listPersonPosts } from "@/lib/community/member-posts";

export const runtime = "nodejs";

/** A person's posts, newest first, only if this viewer may see them (private profiles and blocks: NOT_FOUND). */
export async function GET(request: Request, { params }: { params: Promise<{ username: string }> }) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listPersonPosts(await optionalViewer(), (await params).username, cursor, limit));
  }, "These posts couldn’t be loaded.");
}
