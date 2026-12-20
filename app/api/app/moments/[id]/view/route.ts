import { jsonOk } from "@/lib/http";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { viewMoment } from "@/lib/community/moments";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** Mark a moment seen (its author sees who viewed it). */
export async function POST(request: Request, { params }: Context) {
  return handle(async () => jsonOk(await viewMoment(await requireMemberMutation(request), (await params).id)), "That didn’t work. Try again.");
}
