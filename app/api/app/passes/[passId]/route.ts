import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { guestQrValue } from "@/lib/check-in-qr";
import { getGuestPass } from "@/lib/services/gifts";

export const runtime = "nodejs";

/** A guest pass (a gifted spot claimed without an account): its session, state and the QR the desk scans. */
export async function GET(_request: Request, { params }: { params: Promise<{ passId: string }> }) {
  try {
    const { passId } = await params;
    const view = await getGuestPass(passId);
    if (!view) throw new HttpError(404, "PASS_NOT_FOUND", "That pass was not found.");
    return jsonOk({ ...view, qr: guestQrValue(view.pass.id) });
  } catch (error) {
    return jsonError(error, "This pass couldn’t be loaded. Try again.");
  }
}
