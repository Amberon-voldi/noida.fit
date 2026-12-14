import { jsonOk } from "@/lib/http";
import { photoFromRequest } from "@/lib/media-request";
import { handle, requireMemberMutation } from "@/lib/community/api";
import { uploadPostPhoto } from "@/lib/community/member-posts";

export const runtime = "nodejs";

/** multipart/form-data `file`, or JSON `{ upload }` (lib/media-request.ts): one image for a post (5 MB max, 40 a day). Returns its /media path for POST /api/app/posts. */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const photo = await photoFromRequest(request, viewer.id);
    return jsonOk({ media: await uploadPostPhoto(viewer, photo.file) }, 201);
  }, "Your photo couldn’t be uploaded.");
}
