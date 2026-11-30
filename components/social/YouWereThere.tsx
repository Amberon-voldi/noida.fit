"use client";

import { useParticipation } from "@/components/participation/useParticipation";

/** "You were one of 87" for a member who had a spot. Renders nothing for everyone else. */
export function YouWereThere({ eventId, total }: { eventId: string; total: number }) {
  const state = useParticipation();
  const mine = state.rsvps.some(rsvp => rsvp.eventId === eventId && rsvp.status === "confirmed");
  if (!mine || !total) return null;
  return <p className="mt-4 rounded-xl bg-velocity px-4 py-3 text-sm font-bold text-slate-950">You were part of this one, with {total} others. Thanks for coming along! 🙌</p>;
}
