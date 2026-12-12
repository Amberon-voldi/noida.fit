import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { follow, unfollow } from "@/lib/community/social";

export const runtime = "nodejs";
type Context = { params: Promise<{ username: string }> };

/** Follow a person: "following", or "requested" when their profile is private (they approve first). 200 a day. */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await follow(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}

/** Unfollow, or cancel a request. */
export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await unfollow(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}
