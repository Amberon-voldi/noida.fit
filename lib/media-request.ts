import "server-only";

import { HttpError } from "@/lib/http";
import { MEDIA_MAX_BYTES } from "@/lib/media";
import { readStagedUpload } from "@/lib/media-s3";

/**
 * The photo in an upload request, and its other fields. Either JSON naming a photo the member already uploaded to S3
 * (`{ "upload": "<id>", ... }`, from POST /api/app/media/uploads) or, as before, multipart/form-data with `file`.
 */
export async function photoFromRequest(request: Request, ownerId: string): Promise<{ file: unknown; field: (name: string) => unknown }> {
  const type = request.headers.get("content-type") ?? "";
  if (type.startsWith("application/json")) {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; } catch { throw new HttpError(400, "INVALID_INPUT", "The request could not be read"); }
    if (!body || typeof body !== "object") throw new HttpError(400, "INVALID_INPUT", "The request could not be read");
    return { file: await readStagedUpload(ownerId, body.upload), field: name => body[name] };
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MEDIA_MAX_BYTES + 64 * 1024) throw new HttpError(413, "MEDIA_TOO_LARGE", "Photos must be 5 MB or smaller");
  if (!type.startsWith("multipart/form-data")) throw new HttpError(415, "INVALID_INPUT", "Send the photo as multipart form data");
  let form: FormData;
  try { form = await request.formData(); } catch { throw new HttpError(400, "INVALID_INPUT", "The photo could not be read"); }
  return { file: form.get("file"), field: name => form.get(name) };
}
