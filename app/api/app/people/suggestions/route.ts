import { jsonOk } from "@/lib/http";
import { handle, requireMember } from "@/lib/community/api";
import { suggestions } from "@/lib/community/suggestions";

export const runtime = "nodejs";

/** "Trained with": people checked in to 2+ of the same sessions in the last 180 days. */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const limit = Number(new URL(request.url).searchParams.get("limit") ?? 20);
    return jsonOk(await suggestions(viewer, Number.isFinite(limit) ? limit : 20));
  }, "Suggestions couldn’t be loaded.");
}
