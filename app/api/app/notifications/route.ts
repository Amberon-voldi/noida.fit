import { jsonOk } from "@/lib/http";
import { handle, pageParams, requireMember } from "@/lib/community/api";
import { listNotifications } from "@/lib/community/notify";

export const runtime = "nodejs";

/** My notifications, newest first, with the unread count. */
export async function GET(request: Request) {
  return handle(async () => {
    const viewer = await requireMember();
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listNotifications(viewer, cursor, limit));
  }, "Your notifications couldn’t be loaded.");
}
