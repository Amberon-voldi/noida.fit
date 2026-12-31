import { getCurrentAppwriteUser } from "@/lib/appwrite/server";
import { getEventBySlug } from "@/lib/data";
import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { getGoingSnapshot } from "@/lib/services/going";
import { getUserRsvp } from "@/lib/services/participation";
import { sessionPostIdFor } from "@/lib/community/session-posts";

export const runtime = "nodejs";

/**
 * One session, upcoming or past, for the .fit app: the directory only carries upcoming ones, so share links,
 * past tickets and the passport open through here. Past sessions add the recap (who came); signed in, the
 * member's own ticket comes too, for the confirmation after paying.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params;
    const event = await getEventBySlug(slug);
    if (!event) throw new HttpError(404, "EVENT_NOT_FOUND", "That session was not found.");
    const ended = Date.parse(event.endsAt ?? event.startsAt ?? `${event.date}T23:59:59+05:30`) < Date.now();
    const user = await getCurrentAppwriteUser();
    const [going, rsvp, sessionPostId] = await Promise.all([
      // Who hired a turf is between them and the venue.
      event.rental ? null : getGoingSnapshot(event, { ended }).catch(() => null),
      user ? getUserRsvp(event.id, user.$id).catch(() => null) : null,
      // The session's recap (lib/community/session-posts.ts), once it's built.
      ended && !event.rental ? sessionPostIdFor(event).catch(() => undefined) : undefined,
    ]);
    return jsonOk({ event, ended, going, rsvp, ...(sessionPostId ? { sessionPostId } : {}) });
  } catch (error) {
    return jsonError(error, "This session couldn’t be loaded. Try again.");
  }
}
