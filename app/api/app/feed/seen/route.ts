import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { markFeedSeen } from "@/lib/community/feed";

export const runtime = "nodejs";

/** `{ upTo: itemId }`: everything up to that item has been seen (clears Me.feed.unseen). */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await markFeedSeen(viewer, await readInput(request, z.unknown(), 4096)));
  }, "That didn’t work. Try again.");
}
