import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { block, unblock } from "@/lib/community/social";

export const runtime = "nodejs";
type Context = { params: Promise<{ username: string }> };

/** Block a person: follows both ways and kudos between you go, and you disappear from each other. They aren't told. */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await block(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}

export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await unblock(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}
