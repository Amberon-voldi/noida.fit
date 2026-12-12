import { jsonOk } from "@/lib/http";
import { handle, requireMember } from "@/lib/community/api";
import { checkinKeys } from "@/lib/community/offline";

export const runtime = "nodejs";

/** Public keys and revocations for verifying offline passes with no signal (organizers; cache up to 7 days). */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    return jsonOk(await checkinKeys(viewer, new URL(request.url).searchParams.get("since")));
  }, "The check-in keys couldn’t be loaded.");
}
