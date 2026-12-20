import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { deleteMoment } from "@/lib/community/moments";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** Delete my moment, with its photo, voice note and views. */
export async function DELETE(request: Request, { params }: Context) {
  return handle(async () => jsonOk(await deleteMoment(await requireMemberMutation(request), (await params).id)), "That moment couldn’t be deleted.");
}
