import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams } from "@/lib/community/api";
import { listPersonActivities } from "@/lib/community/activities";

export const runtime = "nodejs";

/** A person's activities, only what this viewer may see (private profiles and blocks: NOT_FOUND). */
export async function GET(request: Request, { params }: { params: Promise<{ username: string }> }) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listPersonActivities(await optionalViewer(), (await params).username, cursor, limit));
  }, "These activities couldn’t be loaded.");
}
