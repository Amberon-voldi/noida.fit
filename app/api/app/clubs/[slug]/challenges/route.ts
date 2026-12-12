import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams } from "@/lib/community/api";
import { listClubChallenges } from "@/lib/community/challenges";

export const runtime = "nodejs";

/** The club's past challenges, newest month first. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listClubChallenges(await optionalViewer(), (await params).slug, cursor, limit));
  }, "Past challenges couldn’t be loaded.");
}
