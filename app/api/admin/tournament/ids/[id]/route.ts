import { requireAdminUser } from "@/lib/admin/auth";
import { HttpError, jsonError } from "@/lib/http";
import { readRegistrationId, registrationIdSchema } from "@/lib/tournament/service";

export const runtime = "nodejs";

/** A player's ID photo, for admins only. Never cached. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminUser();
    const id = registrationIdSchema.parse((await params).id);
    const photo = await readRegistrationId(id);
    if (!photo) throw new HttpError(404, "ID_NOT_FOUND", "This ID photo isn’t stored");
    console.info("[tournament] ID photo viewed", { registration: id, admin: admin.id });
    return new Response(photo.bytes, { headers: { "Content-Type": photo.type, "Cache-Control": "private, no-store", "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin" } });
  } catch (error) { return jsonError(error, "The ID photo could not be opened"); }
}
