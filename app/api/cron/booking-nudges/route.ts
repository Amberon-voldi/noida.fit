import { timingSafeEqual } from "node:crypto";
import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { sendBookingNotices } from "@/lib/services/booking-notices";
import { purgeRegistrationIds, syncPaidSeats } from "@/lib/tournament/service";
import { reconcilePayuPayments } from "@/lib/services/ticket-payments";

export const runtime = "nodejs";

/** Is this the scheduler? It sends `Authorization: Bearer <CRON_SECRET>`; without the secret set, nothing runs. */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24) throw new HttpError(503, "CRON_NOT_CONFIGURED", "Set CRON_SECRET to run scheduled jobs");
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Issues tickets for PayU payments that never settled (reconcilePayuPayments), then sends any booking confirmation or friends' pass links not yet sent (lib/services/booking-notices.ts). The path
 * keeps its old name for the schedulers already calling it; unpaid-hold reminders are no longer sent.
 */
export async function POST(request: Request) {
  try {
    if (!authorized(request)) throw new HttpError(401, "CRON_UNAUTHORIZED", "Not allowed");
    // A failed PayU lookup never stops the emails.
    const payments = await reconcilePayuPayments().catch(error => ({ error: error instanceof HttpError ? error.code : "PAYU_UNREACHABLE" }));
    // Paid tournament players still without a seat on the event get it before the notices go out.
    const tournamentSeats = await syncPaidSeats().catch(() => ({ error: "SYNC_FAILED" }));
    // Tournament ID photos are deleted a week after the event.
    const idPhotos = await purgeRegistrationIds().catch(() => ({ error: "PURGE_FAILED" }));
    return jsonOk({ payments, tournamentSeats, idPhotos, notices: await sendBookingNotices() });
  } catch (error) {
    return jsonError(error, "Booking reminders could not run");
  }
}
