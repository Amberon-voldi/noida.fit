import { jsonOk } from "@/lib/http";
import { handle, optionalViewer } from "@/lib/community/api";
import { getClubChallenge } from "@/lib/community/challenges";

export const runtime = "nodejs";

/** The club's challenge for `?month=YYYY-MM` (default: this IST month), or null. */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  return handle(async () => jsonOk(await getClubChallenge(await optionalViewer(), (await params).slug, new URL(request.url).searchParams.get("month"))), "This challenge couldn’t be loaded.");
}
