import "server-only";

import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query as AppwriteQuery } from "@/lib/appwrite/database";
import { HttpError } from "@/lib/http";
import { isGuestHolder } from "@/lib/services/participation";
import { DAY, type Viewer } from "@/lib/community/api";
import { requireFeature } from "@/lib/community/config";
import { loadGraph, profileByUsername, profilesByIds } from "@/lib/community/people";
import { isMinor, readSettings, readSettingsMany, resolveSettings, writeSettings } from "@/lib/community/settings";
import { cardOf, type PersonCard } from "@/lib/community/social";

export const SUGGESTION_DAYS = 180;
const MIN_SHARED = 2;

interface CheckInRow { eventId: string; userId: string; timestamp: string }

/**
 * "Trained with": people checked in (by an organizer, not by presence) to at least 2 of the same sessions as me in
 * the last 180 days. Computed on read from the check-ins, so it's always current.
 */
export async function suggestions(viewer: Viewer, limit = 20, now = Date.now()): Promise<{ people: PersonCard[] }> {
  requireFeature("suggestions");
  const since = new Date(now - SUGGESTION_DAYS * DAY).toISOString();
  const mine = (await listAppwriteDocuments<CheckInRow>(appwriteCollections.checkins, [AppwriteQuery.equal("userId", viewer.id)]))
    .filter(row => row.timestamp >= since);
  if (!mine.length) return { people: [] };
  const eventIds = [...new Set(mine.map(row => row.eventId))];
  const others: CheckInRow[] = [];
  for (let i = 0; i < eventIds.length; i += 100) {
    others.push(...await listAppwriteDocuments<CheckInRow>(appwriteCollections.checkins, [AppwriteQuery.equal("eventId", eventIds.slice(i, i + 100))]));
  }
  const shared = new Map<string, { count: number; last: string }>();
  for (const row of others) {
    if (row.userId === viewer.id || isGuestHolder(row.userId)) continue;
    const entry = shared.get(row.userId) ?? { count: 0, last: "" };
    entry.count++;
    const mineAt = mine.find(item => item.eventId === row.eventId)?.timestamp ?? row.timestamp;
    if (mineAt > entry.last) entry.last = mineAt;
    shared.set(row.userId, entry);
  }
  const candidates = [...shared].filter(([, entry]) => entry.count >= MIN_SHARED).map(([userId]) => userId);
  if (!candidates.length) return { people: [] };
  const [graph, me, profiles, settings] = await Promise.all([loadGraph(viewer.id), readSettings(viewer.id), profilesByIds(candidates), readSettingsMany(candidates)]);
  const iAmMinor = isMinor(me);
  const dismissed = me.dismissed ?? {};
  const nowIso = new Date(now).toISOString();
  const people = candidates.flatMap(userId => {
    const profile = profiles.get(userId);
    if (!profile || graph.blocked.has(userId) || graph.following.has(userId) || graph.requested.has(userId)) return [];
    if ((dismissed[userId] ?? "") > nowIso) return [];
    const stored = settings.get(userId) ?? {};
    if (!resolveSettings(stored, profile.visibility).discoverable) return [];
    // Never pair a minor with an adult (age unknown counts as adult).
    if (isMinor(stored) !== iAmMinor) return [];
    return [{ profile, ...shared.get(userId)! }];
  }).sort((a, b) => b.count - a.count || b.last.localeCompare(a.last))
    .slice(0, Math.max(1, Math.min(20, limit)));
  return { people: people.map(({ profile, count }) => cardOf(graph, profile, { sharedSessions: count })) };
}

export async function dismissSuggestion(viewer: Viewer, username: string, now = Date.now()): Promise<{ dismissed: true }> {
  requireFeature("suggestions");
  const person = await profileByUsername(username);
  if (!person) throw new HttpError(404, "NOT_FOUND", "That profile isn’t available.");
  const until = new Date(now + SUGGESTION_DAYS * DAY).toISOString();
  const nowIso = new Date(now).toISOString();
  await writeSettings(viewer.id, current => ({
    ...current,
    // Expired entries are dropped as new ones are added, so the map stays small.
    dismissed: { ...Object.fromEntries(Object.entries(current.dismissed ?? {}).filter(([, at]) => at > nowIso)), [person.userId]: until },
  }));
  return { dismissed: true };
}
