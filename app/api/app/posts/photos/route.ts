import { HttpError, jsonOk } from "@/lib/http";
import { MEDIA_MAX_BYTES } from "@/lib/media";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { uploadPostPhoto } from "@/lib/community/member-posts";

export const runtime = "nodejs";

/** multipart/form-data: `file`, one image for a post (5 MB max, 40 a day). Returns its /media path for POST /api/app/posts. */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MEDIA_MAX_BYTES + 64 * 1024) throw new HttpError(413, "MEDIA_TOO_LARGE", "Photos must be 5 MB or smaller");
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) throw new HttpError(415, "INVALID_INPUT", "Send the photo as multipart form data");
    let form: FormData;
    try { form = await request.formData(); } catch { throw new HttpError(400, "INVALID_INPUT", "The photo could not be read"); }
    return jsonOk({ media: await uploadPostPhoto(viewer, form.get("file")) }, 201);
  }, "Your photo couldn’t be uploaded.");
}
