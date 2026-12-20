import { jsonOk } from "@/lib/http";
import { handle, requireMember } from "@/lib/community/api";
import { searchPeople } from "@/lib/community/social";

export const runtime = "nodejs";

/** Find people to follow: `?q=` (username, name or Fitness ID, 2+ characters). */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") ?? 20);
    return jsonOk(await searchPeople(viewer, url.searchParams.get("q") ?? "", Number.isFinite(limit) ? limit : 20));
  }, "Search couldn’t be loaded.");
}
