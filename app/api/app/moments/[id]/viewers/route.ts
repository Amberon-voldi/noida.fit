import { jsonOk } from "@/lib/http";
import { handle, requireMember } from "@/lib/community/api";
import { momentViewers } from "@/lib/community/moments";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** Who saw my moment, most recent first. Its author only. */
export async function GET(_request: Request, { params }: Context) {
  return handle(async () => jsonOk(await momentViewers(await requireMember(), (await params).id)), "Viewers couldn’t be loaded.");
}
