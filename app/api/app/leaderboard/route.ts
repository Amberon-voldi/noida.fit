import type { NextRequest } from "next/server";
import { getClubTopMembers, getClubWeeklySteps, getMonthlyLeaderboard, getWeeklyStepsLeaderboard } from "@/lib/leaderboard";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

/**
 * This month's leaderboard for the .fit app: top members (opted-in only, as "First L.") and top clubs, by
 * verified check-ins. With `?club=<slug>`, that club's top members instead (its "Top this month" board).
 * With `?metric=steps`, the same boards by this India week's phone-counted steps (`count` is the step total).
 */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const club = params.get("club");
    const validClub = club && /^[a-z0-9-]{1,80}$/.test(club) ? club : null;
    const steps = params.get("metric") === "steps";
    const body = steps
      ? validClub ? await getClubWeeklySteps(validClub, 5) : await getWeeklyStepsLeaderboard(10)
      : validClub ? await getClubTopMembers(validClub, 5) : await getMonthlyLeaderboard(10);
    return Response.json(body, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=600" } });
  } catch (error) {
    return jsonError(error, "The leaderboard couldn’t be loaded. Pull to refresh.");
  }
}
