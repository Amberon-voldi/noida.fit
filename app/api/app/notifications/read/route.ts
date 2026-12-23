import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { markRead } from "@/lib/community/notify";

export const runtime = "nodejs";

/** Mark read: `{ upTo }` (it and older), `{ ids }`, or neither (all). */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await markRead(viewer, await readInput(request, z.unknown(), 8192, { optional: true })));
  }, "That didn’t work. Try again.");
}
