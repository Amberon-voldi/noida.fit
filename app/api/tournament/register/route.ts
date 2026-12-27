import { HttpError, jsonError, jsonOk, requireMutationUser, siteOrigin } from "@/lib/http";
import { ID_PHOTO_MAX_BYTES, startRegistration } from "@/lib/tournament/service";
import { registrationSchema } from "@/lib/tournament/winter-rally";

export const runtime = "nodejs";

/** multipart/form-data: `data` (the registration as JSON) and `id` (the player's ID photo). Returns PayU's signed form. */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "tournament-register", 10);
    if (Number(request.headers.get("content-length") ?? 0) > ID_PHOTO_MAX_BYTES + 128 * 1024) throw new HttpError(413, "MEDIA_TOO_LARGE", "The ID photo must be 4 MB or smaller");
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) throw new HttpError(415, "INVALID_INPUT", "Send the registration as multipart form data");
    let data: unknown, photo: unknown;
    try {
      const form = await request.formData();
      data = JSON.parse(String(form.get("data")));
      photo = form.get("id");
    } catch { throw new HttpError(400, "INVALID_INPUT", "The registration could not be read"); }
    const parsed = registrationSchema.safeParse(data);
    if (!parsed.success) throw new HttpError(400, "INVALID_INPUT", "Check every player’s name, mobile number, date of birth and rating");
    return jsonOk(await startRegistration(user, parsed.data, photo, siteOrigin(request)), 201);
  } catch (error) { return jsonError(error, "The registration could not be saved"); }
}
