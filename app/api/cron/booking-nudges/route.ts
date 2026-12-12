import { timingSafeEqual } from "node:crypto";
import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { sendBookingNudges } from "@/lib/services/booking-nudges";
import { sendBookingNotices } from "@/lib/services/booking-notices";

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
 * Reminds members who didn't finish paying while their seat is still held (lib/services/booking-nudges.ts), and
 * sends any booking confirmation or friends' pass links not yet sent (lib/services/booking-notices.ts).
 */
export async function POST(request: Request) {
  try {
    if (!authorized(request)) throw new HttpError(401, "CRON_UNAUTHORIZED", "Not allowed");
    const nudges = await sendBookingNudges();
    const notices = await sendBookingNotices().catch(error => {
      console.error("[booking-notice] Sweep failed", error instanceof Error ? error.message : "unknown");
      return { checked: 0, sent: 0, failed: true };
    });
    return jsonOk({ ...nudges, notices });
  } catch (error) {
    return jsonError(error, "Booking reminders could not run");
  }
}
