import { jsonOk } from "@/lib/http";
import { handle, requireMember } from "@/lib/community/api";
import { nearbyMoments } from "@/lib/community/moments";

export const runtime = "nodejs";

/** Live moments on this part of the map (`?bbox=west,south,east,north`, at most 2° a side): public profiles' and people I follow. */
export async function GET(request: Request) {
  return handle(async () => jsonOk(await nearbyMoments(await requireMember(), new URL(request.url).searchParams.get("bbox"))), "Moments couldn’t be loaded.");
}
