import { HttpError, jsonError, jsonOk, requireMutationUser, siteOrigin } from "@/lib/http";
import { ID_PHOTOS_MAX_TOTAL, startRegistration, type IdPhotos } from "@/lib/tournament/service";
import { registrationSchema } from "@/lib/tournament/winter-rally";

export const runtime = "nodejs";

/**
 * multipart/form-data: `data` (the registration as JSON), `id` (the player's ID photo) and `partner-id-0`, `partner-id-1`… (each
 * partner's, in the order they first appear in the entries). Returns PayU's signed form.
 */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "tournament-register", 10);
    if (Number(request.headers.get("content-length") ?? 0) > ID_PHOTOS_MAX_TOTAL + 128 * 1024) throw new HttpError(413, "MEDIA_TOO_LARGE", "The ID photos are too large together. Take them again, a little further away.");
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) throw new HttpError(415, "INVALID_INPUT", "Send the registration as multipart form data");
    let data: unknown, photos: IdPhotos;
    try {
      const form = await request.formData();
      data = JSON.parse(String(form.get("data")));
      photos = { lead: form.get("id"), partners: Array.from({ length: 12 }, (_, index) => form.get(`partner-id-${index}`)) };
    } catch { throw new HttpError(400, "INVALID_INPUT", "The registration could not be read"); }
    const parsed = registrationSchema.safeParse(data);
    if (!parsed.success) throw new HttpError(400, "INVALID_INPUT", "Check every player’s name, mobile number, date of birth and rating");
    return jsonOk(await startRegistration(user, parsed.data, photos, siteOrigin(request)), 201);
  } catch (error) { return jsonError(error, "The registration could not be saved"); }
}
