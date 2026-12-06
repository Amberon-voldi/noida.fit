import { getOrganizerEvents } from "@/lib/data";
import { jsonError, jsonOk, requireAuthUser } from "@/lib/http";
import { eventIsUpcomingForOrganizer, getOrganizerEventSummaries } from "@/lib/services/organizer";
import { organizerClubs } from "@/lib/services/organizer-events";
import { isAdminUser } from "@/lib/services/participation";

export const runtime = "nodejs";

/**
 * The organizer workspace for the .fit app: every session this account manages (all, for admins) with its
 * counts, split as the website splits them, and the clubs it runs. Guest lists come per session from
 * /api/app/organizer/events/[eventId], so this stays light.
 */
export async function GET() {
  try {
    const user = await requireAuthUser();
    const isAdmin = isAdminUser(user);
    const [events, clubs] = await Promise.all([getOrganizerEvents(user.id, isAdmin), organizerClubs(user)]);
    const summaries = await getOrganizerEventSummaries(user, events);
    return jsonOk({
      isAdmin,
      clubs,
      sessions: summaries.map(summary => ({
        event: summary.event, confirmedRsvps: summary.confirmedRsvps, checkedIn: summary.checkedIn, capacityRemaining: summary.capacityRemaining,
        checkInWindow: summary.checkInWindow, revenue: summary.revenue, payingNow: summary.payingNow, giftsClaimed: summary.giftsClaimed,
        view: summary.event.status === "draft" ? "drafts" : eventIsUpcomingForOrganizer(summary.event) ? "upcoming" : "past",
      })),
    });
  } catch (error) {
    return jsonError(error, "Your sessions couldn’t be loaded. Pull to refresh.");
  }
}
