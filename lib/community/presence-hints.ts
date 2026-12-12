import "server-only";

import { isFeatureOn } from "@/lib/community/config";
import { listRowsIn, Query } from "@/lib/community/store";

/**
 * "eventId:userId" for every member whose linked activity at these events had presence "supported": the
 * organizer's guest list hints at them (OrganizerAttendee.presence) when they weren't checked in. Only the
 * stored result is read, never the route. Empty while activities are switched off or unreadable.
 */
export async function presenceHints(eventIds: string[]): Promise<Set<string>> {
  if (!eventIds.length || !isFeatureOn("activities")) return new Set();
  try {
    const rows = await listRowsIn<{ userId: string; eventId: string; presence?: string }>("activities", "eventId", eventIds, [Query.equal("presence", "supported"), Query.select(["userId", "eventId", "presence"])]);
    return new Set(rows.filter(row => row.presence === "supported").map(row => `${row.eventId}:${row.userId}`));
  } catch {
    return new Set();
  }
}
