import { jsonOk } from "@/lib/http";
import { handle, requireMember } from "@/lib/community/api";
import { myChallenges } from "@/lib/community/challenges";

export const runtime = "nodejs";

/** This month's challenges of the clubs I follow. */
export async function GET() {
  return handle(async () => jsonOk(await myChallenges(await requireMember())), "Your challenges couldn’t be loaded.");
}
