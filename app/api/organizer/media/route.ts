import { jsonError, jsonOk, requireVerifiedMutationUser } from "@/lib/http";
import { photoFromRequest } from "@/lib/media-request";
import { uploadOrganizerBanner } from "@/lib/services/organizer-events";

export const runtime = "nodejs";

/** multipart/form-data `file`, or JSON `{ upload }` (lib/media-request.ts): one image for an event banner. Returns its /media path for the event form. */
export async function POST(request: Request) {
  try {
    const user = await requireVerifiedMutationUser(request, "organizer-media", 20);
    const photo = await photoFromRequest(request, user.id);
    return jsonOk({ media: await uploadOrganizerBanner(user, photo.file) }, 201);
  } catch (error) { return jsonError(error, "The banner could not be uploaded"); }
}
