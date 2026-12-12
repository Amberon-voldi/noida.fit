import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams } from "@/lib/community/api";
import { listFollows } from "@/lib/community/social";

export const runtime = "nodejs";

/** A person's following (private profiles: approved followers only). */
export async function GET(request: Request, { params }: { params: Promise<{ username: string }> }) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listFollows(await optionalViewer(), (await params).username, "following", cursor, limit));
  }, "This list couldn’t be loaded.");
}
