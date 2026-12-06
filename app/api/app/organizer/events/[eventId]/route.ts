import { getOrganizerEvents } from "@/lib/data";
import { HttpError, jsonError, jsonOk, requireAuthUser } from "@/lib/http";
import { readPageMetrics } from "@/lib/metrics";
import { listEventCoupons } from "@/lib/services/event-coupons";
import { isGiftLinksConfigured, isGuestPassesConfigured, listGiftLinks } from "@/lib/services/gifts";
import { getOrganizerEventSummary } from "@/lib/services/organizer";
import { isAdminUser } from "@/lib/services/participation";

export const runtime = "nodejs";

/** One session's dashboard, as on the website: guests, check-in counts, revenue, gift links, coupons and page activity. */
export async function GET(_request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await params;
    const user = await requireAuthUser();
    const event = (await getOrganizerEvents(user.id, isAdminUser(user))).find(item => item.id === eventId);
    if (!event) throw new HttpError(404, "EVENT_NOT_FOUND", "That session isn’t one you manage.");
    const [summary, giftLinks, coupons, activity] = await Promise.all([
      getOrganizerEventSummary(user, event),
      isGiftLinksConfigured() ? listGiftLinks(user, eventId).catch(error => {
        if (error instanceof HttpError && error.code === "GIFTS_NOT_CONFIGURED") return null;
        throw error;
      }) : null,
      listEventCoupons(user, eventId).catch(error => {
        if (error instanceof HttpError && error.code === "COUPONS_NOT_CONFIGURED") return [];
        throw error;
      }),
      readPageMetrics("event", eventId).catch(() => null),
    ]);
    return jsonOk({ summary, giftLinks, guestPasses: isGuestPassesConfigured(), coupons, activity });
  } catch (error) {
    return jsonError(error, "This session’s dashboard couldn’t be loaded. Pull to refresh.");
  }
}
