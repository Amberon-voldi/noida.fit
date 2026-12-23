import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { createMemberPost } from "@/lib/community/member-posts";

export const runtime = "nodejs";

/** Post: `{ clientId, body?, photos?: ["/media/<id>"], eventSlug? }` (text or a photo; idempotent on clientId, 20 an hour). */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const { post, created } = await createMemberPost(viewer, await readInput(request, z.unknown()));
    return jsonOk({ post }, created ? 201 : 200);
  }, "Your post couldn’t be shared.");
}
