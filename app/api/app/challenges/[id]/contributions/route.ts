import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams } from "@/lib/community/api";
import { listContributions } from "@/lib/community/challenges";

export const runtime = "nodejs";

/** Contributors by rank; people who can't be named are counted in `others`. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listContributions(await optionalViewer(), (await params).id, cursor, limit));
  }, "Contributors couldn’t be loaded.");
}
