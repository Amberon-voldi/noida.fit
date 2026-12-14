import { uploadListingImage } from "@/lib/admin/media";
import { setProfileImage } from "@/lib/appwrite/profiles";
import { DAY, handle, rateLimit, requireMemberMutation } from "@/lib/community/api";
import { HttpError, jsonOk } from "@/lib/http";
import { MEDIA_MAX_BYTES } from "@/lib/media";

export const runtime = "nodejs";

type Kind = "avatar" | "banner";
function kindOf(value: unknown): Kind {
  if (value === "avatar" || value === "banner") return value;
  throw new HttpError(400, "INVALID_INPUT", "Say which photo: avatar or banner");
}

/**
 * Your profile photo or banner. POST multipart/form-data `kind` (avatar | banner) and `file` (an image, 5 MB max,
 * 20 a day): stored as /media, set on your profile, returned as `{ media: { path } }` (as post photos are). DELETE ?kind=…: back to the drawn one.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MEDIA_MAX_BYTES + 64 * 1024) throw new HttpError(413, "MEDIA_TOO_LARGE", "Photos must be 5 MB or smaller");
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) throw new HttpError(415, "INVALID_INPUT", "Send the photo as multipart form data");
    let form: FormData;
    try { form = await request.formData(); } catch { throw new HttpError(400, "INVALID_INPUT", "The photo could not be read"); }
    const kind = kindOf(form.get("kind"));
    rateLimit("profile-photo", viewer.id, 20, DAY);
    const { path } = await uploadListingImage(form.get("file"));
    await setProfileImage(viewer.id, kind, path);
    return jsonOk({ media: { path } }, 201);
  }, "Your photo couldn’t be uploaded.");
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    await setProfileImage(viewer.id, kindOf(new URL(request.url).searchParams.get("kind")), null);
    return jsonOk({ removed: true });
  }, "Your photo couldn’t be removed.");
}
