import "server-only";

import { appwriteCollections } from "@/lib/appwrite/config";
import { listAppwriteDocuments, Query as AppwriteQuery } from "@/lib/appwrite/database";
import { getCommunityBySlug, getEventAnyStatus, getEventBySlug, getEvents } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { isGuestHolder } from "@/lib/services/participation";
import { DAY, MINUTE, paginate, sortBy, type Page, type Viewer } from "@/lib/community/api";
import { activitiesForEvents, type ActivityDoc } from "@/lib/community/activities";
import { isFeatureOn, requireFeature } from "@/lib/community/config";
import type { Sport } from "@/lib/community/geo";
import { engagementFor, type KudosState } from "@/lib/community/hooks";
import { notify } from "@/lib/community/notify";
import { canSeeActivity, canSeePerson, loadGraph, personRef, profilesByIds, type Graph, type PersonRef } from "@/lib/community/people";
import type { Presence } from "@/lib/community/presence";
import { isMinor, readSettingsMany, resolveSettings } from "@/lib/community/settings";
import { createRow, getRow, keyId, listRows, listRowsIn, Query, type Doc } from "@/lib/community/store";
import type { ActivityCategory } from "@/types/community";
import type { Event } from "@/types/event";

/** The group's shared recap of a session, built once it's over (docs § 2). */
export interface SessionPost {
  id: string;
  event: { id: string; slug: string; title: string; category: ActivityCategory; startsAt: string; endsAt?: string; venueName: string; sector: string };
  club: { slug: string; name: string; crestUrl?: string };
  checkedInCount: number;
  attendees: SessionAttendee[];
  hiddenAttendees: number;
  totals: { activities: number; distanceM: number; movingMs: number };
  recapPhotos: string[];
  routePreview?: string;
  kudos: KudosState; commentsCount: number;
  createdAt: string; updatedAt: string;
}
export interface SessionAttendee {
  person: PersonRef;
  activity?: { id: string; sport: Sport; distanceM: number; movingMs: number; presence: Presence };
}

export interface SessionPostRow { eventId: string; communitySlug: string; createdAt: string }
export type SessionPostDoc = Doc<SessionPostRow>;

/** Updates stop a week after the post is built (deletions still apply). */
export const FREEZE_MS = 7 * DAY;
const MAX_ATTENDEES = 50;

export const sessionPostId = (eventId: string) => keyId("sp_", eventId);

/** Check-in closes an hour after the end; open-ended sessions close at midnight IST after their day. */
export function postReadyAt(event: Pick<Event, "date" | "endsAt" | "startsAt" | "openEnded">): number {
  if (event.openEnded) {
    const midnight = Date.parse(`${event.date}T00:00:00+05:30`);
    if (Number.isFinite(midnight)) return midnight + DAY;
  }
  return Date.parse(event.endsAt ?? event.startsAt ?? `${event.date}T23:59:59+05:30`) + 60 * MINUTE;
}

interface CheckInRow { eventId: string; userId: string; timestamp: string }
const checkinsFor = (eventIds: string[]) => eventIds.length
  ? listAppwriteDocuments<CheckInRow>(appwriteCollections.checkins, [AppwriteQuery.equal("eventId", eventIds)])
  : Promise.resolve([]);

/**
 * The event's post, built when its check-in has closed and at least one person checked in. Building it tells the
 * people checked in that the recap is ready. Returns null before then.
 */
export async function ensureSessionPost(event: Event, now = Date.now()): Promise<SessionPostDoc | null> {
  const id = sessionPostId(event.id);
  const existing = await getRow<SessionPostRow>("sessionPosts", id);
  if (existing) return existing;
  if (event.status && event.status !== "published") return null;
  if (now < postReadyAt(event)) return null;
  const checkins = await checkinsFor([event.id]);
  if (!checkins.length) return null;
  const { row, created } = await createRow<SessionPostRow>("sessionPosts", id, { eventId: event.id, communitySlug: event.communitySlug, createdAt: new Date(now).toISOString() });
  if (created) {
    for (const checkin of checkins) {
      if (!isGuestHolder(checkin.userId)) await notify(checkin.userId, "session_post_ready", null, { subject: { type: "session_post", id: row.$id, title: event.title } }, now);
    }
  }
  return row;
}

/** Builds every post that's due among recently ended sessions (the scheduler, or a read that finds one missing). */
export async function buildDueSessionPosts(events?: Event[], now = Date.now()): Promise<number> {
  if (!isFeatureOn("posts")) return 0;
  const recent = (events ?? await getEvents()).filter(event => {
    const ready = postReadyAt(event);
    return ready <= now && ready > now - 14 * DAY;
  });
  let built = 0;
  for (const event of recent) if (await ensureSessionPost(event, now)) built++;
  return built;
}

/** The activity each member linked to an event, the longest one when there are several, within the freeze. */
function linkedWithinFreeze(rows: ActivityDoc[], post: SessionPostRow): ActivityDoc[] {
  const frozenAt = Date.parse(post.createdAt) + FREEZE_MS;
  return rows.filter(row => !row.linkedAt || Date.parse(row.linkedAt) <= frozenAt);
}

export async function shapeSessionPosts(viewerId: string | null, rows: SessionPostDoc[], graph?: Graph): Promise<SessionPost[]> {
  if (!rows.length) return [];
  const loaded = graph ?? await loadGraph(viewerId);
  const eventIds = rows.map(row => row.eventId);
  const events = new Map<string, Event | undefined>();
  await Promise.all(eventIds.map(async id => events.set(id, await getEventAnyStatus(id).catch(() => undefined))));
  const [checkins, activities, engagement] = await Promise.all([checkinsFor(eventIds), activitiesForEvents(eventIds), engagementFor("session_post", rows, loaded)]);
  const memberIds = [...new Set([...checkins.map(row => row.userId).filter(id => !isGuestHolder(id)), ...activities.map(row => row.userId)])];
  const [profiles, settings] = await Promise.all([profilesByIds(memberIds), readSettingsMany(memberIds)]);
  const clubs = new Map<string, Awaited<ReturnType<typeof getCommunityBySlug>>>();
  for (const row of rows) if (!clubs.has(row.communitySlug)) clubs.set(row.communitySlug, await getCommunityBySlug(row.communitySlug).catch(() => undefined));

  return rows.flatMap(row => {
    const event = events.get(row.eventId);
    if (!event) return [];
    const here = checkins.filter(checkin => checkin.eventId === row.eventId);
    const linked = linkedWithinFreeze(activities.filter(activity => activity.eventId === row.eventId), row);
    const longest = new Map<string, ActivityDoc>();
    for (const activity of linked) if (!longest.has(activity.userId) || activity.distanceM > longest.get(activity.userId)!.distanceM) longest.set(activity.userId, activity);
    // Listed only if the viewer could see the person's activities, they share activity and appear in session posts.
    const listable = here.filter(checkin => {
      if (isGuestHolder(checkin.userId)) return false;
      const profile = profiles.get(checkin.userId);
      if (!profile) return false;
      if (checkin.userId === viewerId) return true;
      const stored = settings.get(checkin.userId) ?? {};
      if (!canSeePerson(loaded, profile) || !profile.showActivity || !resolveSettings(stored, profile.visibility).appearInSessionPosts) return false;
      // Minors are only ever shown to people they've approved.
      return !isMinor(stored) || loaded.following.has(checkin.userId);
    }).sort((a, b) => Number(loaded.following.has(b.userId)) - Number(loaded.following.has(a.userId)) || a.timestamp.localeCompare(b.timestamp))
      .slice(0, MAX_ATTENDEES);
    const attendees: SessionAttendee[] = listable.map(checkin => {
      const profile = profiles.get(checkin.userId)!;
      const activity = longest.get(checkin.userId);
      const visible = activity && canSeeActivity(loaded, activity, profile, isMinor(settings.get(checkin.userId) ?? {}));
      return {
        person: personRef(profile),
        ...(activity && visible ? { activity: { id: activity.$id, sport: activity.sport, distanceM: activity.distanceM, movingMs: activity.movingMs, presence: activity.presence ?? "ineligible" } } : {}),
      };
    });
    // A privacy-safe aggregate: everyone's distance once 3+ activities are linked, else only what's shown.
    const counted = linked.length >= 3 ? linked : attendees.flatMap(attendee => attendee.activity ? [linked.find(item => item.$id === attendee.activity!.id)!] : []);
    const updatedAt = [row.createdAt, ...linked.map(activity => activity.updatedAt)].filter(time => Date.parse(time) <= Date.parse(row.createdAt) + FREEZE_MS).sort().at(-1)!;
    const club = clubs.get(row.communitySlug);
    const extra = engagement.get(row.$id);
    const route = (event as Event & { route?: { polyline?: string } }).route;
    return [{
      id: row.$id,
      event: { id: event.id, slug: event.slug, title: event.title, category: event.category, startsAt: event.startsAt ?? `${event.date}T00:00:00+05:30`, ...(event.endsAt ? { endsAt: event.endsAt } : {}), venueName: event.venueName, sector: event.sector },
      club: { slug: row.communitySlug, name: club?.name ?? event.communityName, ...(club?.crestUrl ?? event.communityCrestUrl ? { crestUrl: club?.crestUrl ?? event.communityCrestUrl } : {}) },
      checkedInCount: here.length,
      attendees,
      hiddenAttendees: here.length - attendees.length,
      totals: { activities: counted.length, distanceM: counted.reduce((sum, item) => sum + item.distanceM, 0), movingMs: counted.reduce((sum, item) => sum + item.movingMs, 0) },
      recapPhotos: event.recapPhotos ?? [],
      ...(route?.polyline ? { routePreview: route.polyline } : {}),
      kudos: extra?.kudos ?? { count: 0, mine: false, recent: [] },
      commentsCount: extra?.commentsCount ?? 0,
      createdAt: row.createdAt, updatedAt,
    }];
  });
}

const notFound = () => new HttpError(404, "NOT_FOUND", "That recap isn’t available.");

export async function getSessionPostRow(id: string): Promise<SessionPostDoc | null> {
  if (!/^sp_[A-Za-z0-9]{8,33}$/.test(id)) return null;
  const row = await getRow<SessionPostRow>("sessionPosts", id);
  if (!row) return null;
  const event = await getEventAnyStatus(row.eventId).catch(() => undefined);
  return event && event.status !== "cancelled" && event.status !== "draft" ? row : null;
}

export async function getSessionPost(viewer: Viewer | null, id: string): Promise<SessionPost> {
  requireFeature("posts");
  const row = await getSessionPostRow(id);
  if (!row) throw notFound();
  const [post] = await shapeSessionPosts(viewer?.id ?? null, [row]);
  if (!post) throw notFound();
  return post;
}

export async function getEventSessionPost(viewer: Viewer | null, slug: string): Promise<SessionPost | null> {
  requireFeature("posts");
  const event = await getEventBySlug(slug);
  if (!event) throw new HttpError(404, "NOT_FOUND", "That session wasn’t found.");
  const row = await ensureSessionPost(event);
  if (!row) return null;
  return (await shapeSessionPosts(viewer?.id ?? null, [row]))[0] ?? null;
}

/** EventDetail.sessionPostId, once built. */
export async function sessionPostIdFor(event: Event): Promise<string | undefined> {
  if (!isFeatureOn("posts")) return undefined;
  return (await ensureSessionPost(event))?.$id;
}

export async function listClubSessionPosts(viewer: Viewer | null, slug: string, cursor: string | null, limit: number): Promise<Page<SessionPost>> {
  requireFeature("posts");
  const club = await getCommunityBySlug(slug);
  if (!club) throw new HttpError(404, "NOT_FOUND", "That club wasn’t found.");
  await buildDueSessionPosts((await getEvents()).filter(event => event.communitySlug === slug));
  const rows = await listRows<SessionPostRow>("sessionPosts", [Query.equal("communitySlug", slug)]);
  const page = paginate(sortBy(rows, row => row.createdAt, row => row.$id), row => row.createdAt, row => row.$id, cursor, limit);
  const live = (await Promise.all(page.items.map(row => getSessionPostRow(row.$id)))).filter((row): row is SessionPostDoc => Boolean(row));
  return { items: await shapeSessionPosts(viewer?.id ?? null, live), nextCursor: page.nextCursor };
}

/** Existing posts for these events: event ID → post ID. */
export async function postsForEvents(eventIds: string[]): Promise<Map<string, string>> {
  if (!eventIds.length || !isFeatureOn("posts")) return new Map();
  const rows = await listRowsIn<SessionPostRow>("sessionPosts", "$id", eventIds.map(sessionPostId));
  return new Map(rows.map(row => [row.eventId, row.$id]));
}
