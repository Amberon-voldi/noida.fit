import { uploadListingImage } from "@/lib/admin/media";
import { setProfileImage } from "@/lib/appwrite/profiles";
import { DAY, handle, rateLimit, requireMemberMutation } from "@/lib/community/api";
import { HttpError, jsonOk } from "@/lib/http";
import { photoFromRequest } from "@/lib/media-request";

export const runtime = "nodejs";

type Kind = "avatar" | "banner";
function kindOf(value: unknown): Kind {
  if (value === "avatar" || value === "banner") return value;
  throw new HttpError(400, "INVALID_INPUT", "Say which photo: avatar or banner");
}

/**
 * Your profile photo or banner. POST multipart/form-data `kind` (avatar | banner) and `file`, or JSON `{ kind, upload }`
 * for a photo uploaded straight to storage (lib/media-request.ts). An image, 5 MB max,
 * 20 a day): stored as /media, set on your profile, returned as `{ media: { path } }` (as post photos are). DELETE ?kind=…: back to the drawn one.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const photo = await photoFromRequest(request, viewer.id);
    const kind = kindOf(photo.field("kind"));
    rateLimit("profile-photo", viewer.id, 20, DAY);
    const { path } = await uploadListingImage(photo.file);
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
