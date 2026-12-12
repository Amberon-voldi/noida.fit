import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { removeFollower } from "@/lib/community/social";

export const runtime = "nodejs";

/** Remove one of my followers. */
export async function DELETE(request: Request, { params }: { params: Promise<{ username: string }> }) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await removeFollower(viewer, (await params).username));
  }, "That didn’t work. Try again.");
}
