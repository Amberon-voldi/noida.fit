import { z } from "@/lib/zod";
import { requireAdminUser } from "@/lib/admin/auth";
import { HttpError, jsonError } from "@/lib/http";
import { readRegistrationId, registrationIdSchema } from "@/lib/tournament/service";

export const runtime = "nodejs";

/** A player's ID photo, for admins only, or with `?partner=N` that partner's. Never cached. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminUser();
    const id = registrationIdSchema.parse((await params).id);
    const which = new URL(request.url).searchParams.get("partner");
    const partner = which === null ? undefined : z.coerce.number().int().min(0).max(20).parse(which);
    const photo = await readRegistrationId(id, partner);
    if (!photo) throw new HttpError(404, "ID_NOT_FOUND", "This ID photo isn’t stored");
    console.info("[tournament] ID photo viewed", { registration: id, ...(partner === undefined ? {} : { partner }), admin: admin.id });
    return new Response(photo.bytes, { headers: { "Content-Type": photo.type, "Cache-Control": "private, no-store", "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin" } });
  } catch (error) { return jsonError(error, "The ID photo could not be opened"); }
}
