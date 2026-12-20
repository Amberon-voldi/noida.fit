import { DAY, handle, rateLimit, requireMemberMutation } from "@/lib/community/api";
import { jsonOk } from "@/lib/http";
import { createStagedUpload } from "@/lib/media-s3";

export const runtime = "nodejs";

/**
 * Start a photo (or, with `{ "kind": "audio" }`, a voice note) upload straight to storage. Returns `{ upload, url, fields, maxBytes }`: POST multipart/form-data to
 * `url` with every field in `fields`, then `Content-Type` (the image's type), then `file` last. Then send
 * `{ "upload": upload, ... }` as JSON to the endpoint that uses the photo (profile photo, post photo, event banner).
 * 503 DIRECT_UPLOAD_OFF when storage isn't S3: send the photo to that endpoint as multipart instead.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    rateLimit("media-upload", viewer.id, 120, DAY);
    // `{ "kind": "audio" }` stages a voice note instead of a photo.
    const body = await request.json().catch(() => null) as { kind?: unknown } | null;
    return jsonOk(await createStagedUpload(viewer.id, body?.kind === "audio" ? "audio" : "image"), 201);
  }, "The upload couldn’t be started.");
}
