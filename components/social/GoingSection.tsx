import { getGoingSnapshot } from "@/lib/services/going";
import { WhoIsGoing } from "./WhoIsGoing";
import { EventRecap } from "./EventRecap";
import type { Event } from "@/types/event";

/** Streamed into the event page (inside Suspense): the page never waits on the guest list. Renders nothing if it can't be read. */
export async function GoingSection({ event }: { event: Event }) {
  const snapshot = await getGoingSnapshot(event).catch(() => null);
  return snapshot ? <WhoIsGoing snapshot={snapshot} communityName={event.communityName} /> : null;
}

export async function RecapSection({ event }: { event: Event }) {
  const snapshot = await getGoingSnapshot(event, { ended: true }).catch(() => null);
  return <EventRecap eventId={event.id} title={event.title} checkedIn={snapshot?.checkedIn ?? 0} going={snapshot?.going ?? 0} photos={event.recapPhotos ?? []} />;
}
