import { z } from "@/lib/zod";
import { jsonError, jsonOk, readJson, requireVerifiedMutationUser } from "@/lib/http";
import { setRecapPhotos } from "@/lib/services/organizer-events";

export const runtime = "nodejs";

/** Sets a session's recap photos: `{ photos: ["/media/<id>", …] }` (up to 24, uploaded through /api/organizer/media). */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const user = await requireVerifiedMutationUser(request, "organizer-recap", 60);
    const { eventId } = await params;
    const { photos } = await readJson(request, z.object({ photos: z.unknown() }).strict(), 8_192);
    return jsonOk(await setRecapPhotos(user, eventId, photos));
  } catch (error) {
    return jsonError(error, "The recap photos could not be saved");
  }
}
