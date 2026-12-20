import { jsonOk } from "@/lib/http";
import { handle, pageParams, requireMember } from "@/lib/community/api";
import { momentArchive } from "@/lib/community/moments";

export const runtime = "nodejs";

/** Every moment I've dropped, newest first (`?cursor&limit`). */
export async function GET(request: Request) {
  return handle(async () => {
    const { cursor, limit } = pageParams(request, 30, 100);
    return jsonOk(await momentArchive(await requireMember(), cursor, limit));
  }, "Your moments couldn’t be loaded.");
}
