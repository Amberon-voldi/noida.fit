import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { deleteComment } from "@/lib/community/engagement";

export const runtime = "nodejs";

/** Delete a comment: its author, the subject's owner (a session post's club organizers) or an admin. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => jsonOk(await deleteComment(await requireMemberMutation(request), (await params).id)), "This comment couldn’t be deleted.");
}
