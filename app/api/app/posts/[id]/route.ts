import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, requireMemberMutation } from "@/lib/community/api";
import { deleteMemberPost, getMemberPost } from "@/lib/community/member-posts";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** One member's post, if the viewer may see its author. */
export async function GET(_request: Request, { params }: Context) {
  return handle(async () => jsonOk({ post: await getMemberPost(await optionalViewer(), (await params).id) }), "This post couldn’t be loaded.");
}

/** Delete your post (or, for admins, anyone's); its kudos and comments go too. */
export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => jsonOk(await deleteMemberPost(await requireMemberMutation(request), (await params).id)), "That post couldn’t be deleted.");
}
