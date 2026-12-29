import { auth } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { leaderboard } from "@/lib/tournament/game";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The court game's leaderboard: the top ten, and where the signed-in member stands. */
export async function GET() {
  try {
    const session = await auth();
    return jsonOk(await leaderboard(session?.user.id));
  } catch (error) { return jsonError(error, "The leaderboard could not be loaded"); }
}
