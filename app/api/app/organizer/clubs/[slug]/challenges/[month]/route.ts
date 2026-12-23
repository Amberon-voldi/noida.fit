import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { deleteChallenge, putChallenge } from "@/lib/community/challenges";

export const runtime = "nodejs";
type Context = { params: Promise<{ slug: string; month: string }> };

/** Set the club's challenge for a month (this one or later). */
export async function PUT(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const { slug, month } = await params;
    return jsonOk(await putChallenge(viewer, slug, month, await readInput(request, z.unknown(), 4096)));
  }, "The challenge couldn’t be saved.");
}

/** Remove it (not for past months). */
export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const { slug, month } = await params;
    return jsonOk(await deleteChallenge(viewer, slug, month));
  }, "The challenge couldn’t be removed.");
}
