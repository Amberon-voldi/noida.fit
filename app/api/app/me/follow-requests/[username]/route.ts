import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { acceptFollowRequest, declineFollowRequest } from "@/lib/community/social";

export const runtime = "nodejs";
type Context = { params: Promise<{ username: string }> };

/** Accept a follow request. */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await acceptFollowRequest(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}

/** Decline it; the requester isn't told. */
export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await declineFollowRequest(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}
