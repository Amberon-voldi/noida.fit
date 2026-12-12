import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query } from "@/lib/appwrite/database";
import { jsonError, jsonOk, requireAuthUser } from "@/lib/http";
import { isPayuConfigured } from "@/lib/payments/payu";
import { getManagedEventRecord, organizerVenues } from "@/lib/services/organizer-events";
import { tiersOf } from "@/lib/ticket-tiers";

export const runtime = "nodejs";

/**
 * A session's editor values for the .fit app, as the website's edit page builds them, with `updatedAt` (sent
 * back as `expectedUpdatedAt` so two editors never overwrite each other) and the venues to choose from.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const { eventId } = await params;
    const user = await requireAuthUser();
    const stored = await getManagedEventRecord(user, eventId);
    const [venues, rsvps] = await Promise.all([
      organizerVenues(),
      listAppwriteDocuments<{ status: string }>(appwriteCollections.rsvps, [Query.equal("eventId", eventId), Query.select(["status"])]),
    ]);
    const record = stored.record;
    const venueList = venues.map(place => ({ slug: place.slug, name: place.name, detail: place.sector }));
    if (!venueList.some(place => place.slug === record.venueSlug)) venueList.unshift({ slug: String(record.venueSlug), name: String(record.venueName), detail: String(record.sector) });
    const text = (key: string) => typeof record[key] === "string" ? record[key] as string : undefined;
    return jsonOk({
      eventId,
      expectedUpdatedAt: stored.updatedAt,
      clubName: String(record.communityName),
      communitySlug: String(record.communitySlug),
      confirmedRsvps: rsvps.filter(rsvp => rsvp.status === "confirmed").length,
      payOnline: isPayuConfigured() && record.demo !== true,
      venues: venueList,
      values: {
        title: String(record.title), description: String(record.description), date: String(record.date),
        startTime: String(record.startTime), endTime: String(record.endTime), venueSlug: String(record.venueSlug),
        capacity: Number(record.capacity), price: String(record.price), status: record.status,
        level: text("level"), distance: text("distance"), pace: text("pace"), routeOverview: text("routeOverview"),
        lateSignup: record.lateSignup === true, bookingClosesAt: text("bookingClosesAt"), coverImageUrl: text("coverImageUrl"),
        tiers: tiersOf(record), openEnded: record.openEnded === true,
        meetingPoint: record.meetingPoint && typeof record.meetingPoint === "object" ? record.meetingPoint : null,
        route: record.route && typeof record.route === "object" ? record.route : null,
        whatToBring: Array.isArray(record.whatToBring) ? record.whatToBring.map(String) : [],
      },
    });
  } catch (error) {
    return jsonError(error, "This session couldn’t be opened for editing. Try again.");
  }
}
