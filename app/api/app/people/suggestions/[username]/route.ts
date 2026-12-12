import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { dismissSuggestion } from "@/lib/community/suggestions";

export const runtime = "nodejs";

/** Hide this suggestion for 180 days. */
export async function DELETE(request: Request, { params }: { params: Promise<{ username: string }> }) {
  return handle(async () => jsonOk(await dismissSuggestion(await requireMemberMutation(request), (await params).username)), "That didn’t work. Try again.");
}
