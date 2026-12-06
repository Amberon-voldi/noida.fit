import type { NextRequest } from "next/server";
import { getClubTopMembers, getMonthlyLeaderboard } from "@/lib/leaderboard";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

/**
 * This month's leaderboard for the .fit app: top members (opted-in only, as "First L.") and top clubs, by
 * verified check-ins. With `?club=<slug>`, that club's top members instead (its "Top this month" board).
 */
export async function GET(request: NextRequest) {
  try {
    const club = request.nextUrl.searchParams.get("club");
    const body = club && /^[a-z0-9-]{1,80}$/.test(club) ? await getClubTopMembers(club, 5) : await getMonthlyLeaderboard(10);
    return Response.json(body, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=600" } });
  } catch (error) {
    return jsonError(error, "The leaderboard couldn’t be loaded. Pull to refresh.");
  }
}
