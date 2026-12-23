import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { batchCheckins } from "@/lib/community/offline";

export const runtime = "nodejs";

/** Check-ins scanned offline, re-verified by the server (1–500 per upload, idempotent per device and clientId). */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  return handle(async () => {
    const { eventId } = await params;
    const viewer = await requireMemberMutation(request);
    return jsonOk(await batchCheckins(viewer, eventId, await readInput(request, z.unknown(), 1024 * 1024)));
  }, "These check-ins couldn’t be uploaded. They’re kept on this phone; we’ll try again.");
}
