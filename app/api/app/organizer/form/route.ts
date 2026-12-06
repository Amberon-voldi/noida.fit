import { jsonError, jsonOk, requireAuthUser } from "@/lib/http";
import { isPayuConfigured } from "@/lib/payments/payu";
import { organizerClubs, organizerVenues } from "@/lib/services/organizer-events";

export const runtime = "nodejs";

/** What a new session needs in the .fit app: the clubs this account runs, the venues, and whether paid tiers can sell online. */
export async function GET() {
  try {
    const user = await requireAuthUser();
    const [clubs, venues] = await Promise.all([organizerClubs(user), organizerVenues()]);
    return jsonOk({
      clubs: clubs.map(club => ({ slug: club.slug, name: club.name, demo: club.demo === true })),
      venues: venues.map(place => ({ slug: place.slug, name: place.name, detail: place.sector })),
      payOnline: isPayuConfigured(),
    });
  } catch (error) {
    return jsonError(error, "The session form couldn’t be loaded. Try again.");
  }
}
