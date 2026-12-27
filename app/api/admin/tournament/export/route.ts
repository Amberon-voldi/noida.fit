import { requireAdminUser } from "@/lib/admin/auth";
import { jsonError } from "@/lib/http";
import { listRegistrations, registrationsCsv } from "@/lib/tournament/service";

export const runtime = "nodejs";

export async function GET() {
  try {
    await requireAdminUser();
    // The byte-order mark makes Excel read names as UTF-8.
    return new Response(`\uFEFF${registrationsCsv(await listRegistrations())}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="winter-rally-registrations.csv"', "Cache-Control": "private, no-store" } });
  } catch (error) { return jsonError(error, "The list could not be exported"); }
}
