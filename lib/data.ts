import "server-only";

import { cache } from "react";
import { connection } from "next/server";
import type { Community } from "@/types/community";
import type { Event } from "@/types/event";
import type { Place } from "@/types/place";
import type { Activity } from "@/types/activity";
import { appwriteCollections } from "@/lib/appwrite/config";
import { getAppwriteDocument, listAppwriteDocuments, listSharedAppwriteDocuments, Query } from "@/lib/appwrite/database";
import type { AppwriteDocument } from "@/lib/appwrite/database";
import { allClubOrganizers, organizerIdsOf, runsEvent } from "@/lib/services/organizers";

type ContentDocument = Record<string, unknown>;

function decodePayload<T extends object>(document: AppwriteDocument<ContentDocument>): T {
  if (typeof document.payload !== "string") throw new Error(`Malformed Appwrite content document ${document.$id}`);
  let payload: unknown;
  try {
    payload = JSON.parse(document.payload);
  } catch {
    throw new Error(`Malformed Appwrite content payload ${document.$id}`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Malformed Appwrite content payload ${document.$id}`);
  }
  return { ...(payload as Record<string, unknown>), id: document.$id } as T;
}

/** Organizer account IDs are private (lib/services/organizers.ts): listings never carry them. */
function withoutOrganizers<T extends object>(record: T): T {
  const copy: Record<string, unknown> = { ...(record as Record<string, unknown>) };
  delete copy.organizerUserId;
  delete copy.organizerUserIds;
  // Discount codes are encrypted, but listings have no use for them at all.
  delete copy.coupons;
  return copy as T;
}

function decodeActivity(document: AppwriteDocument<ContentDocument>): Activity {
  const activity = decodePayload<Activity>(document);
  return {
    ...activity,
    id: document.$id,
    slug: String(document.slug ?? activity.slug),
    name: String(document.name ?? activity.name),
    status: String(document.status ?? activity.status ?? "published") as Activity["status"],
    demo: Boolean(document.demo ?? activity.demo),
  };
}

function decodeCommunity(document: AppwriteDocument<ContentDocument>): Community {
  const community = withoutOrganizers(decodePayload<Community>(document));
  return {
    ...community,
    id: document.$id,
    slug: String(document.slug ?? community.slug),
    activityId: document.activityId ? String(document.activityId) : community.activityId,
    status: String(document.status ?? community.status ?? "published") as Community["status"],
    demo: Boolean(document.demo ?? community.demo),
  };
}

function decodeEvent(document: AppwriteDocument<ContentDocument>): Event {
  const event = withoutOrganizers(decodePayload<Event>(document));
  return {
    ...event,
    id: document.$id,
    slug: String(document.slug ?? event.slug),
    title: String(document.title ?? event.title),
    activityId: document.activityId ? String(document.activityId) : event.activityId,
    communitySlug: String(document.communitySlug ?? event.communitySlug),
    venueSlug: String(document.venueSlug ?? event.venueSlug),
    sector: String(document.sector ?? event.sector),
    date: String(document.date ?? event.date),
    startsAt: String(document.startsAt ?? event.startsAt),
    endsAt: String(document.endsAt ?? event.endsAt),
    featured: Boolean(document.featured ?? event.featured),
    capacity: typeof document.capacity === "number" ? document.capacity : event.capacity,
    status: String(document.status ?? event.status ?? "published") as Event["status"],
    demo: Boolean(document.demo ?? event.demo),
  };
}

function decodePlace(document: AppwriteDocument<ContentDocument>): Place {
  const place = decodePayload<Place>(document);
  return {
    ...place,
    id: document.$id,
    slug: String(document.slug ?? place.slug),
    sector: String(document.sector ?? place.sector),
    featured: Boolean(document.featured ?? place.featured),
    status: String(document.status ?? place.status ?? "published") as Place["status"],
    demo: Boolean(document.demo ?? place.demo),
  };
}

const loadActivities = cache(async (): Promise<Activity[]> => {
  // Live Appwrite reads require runtime credentials, never deployment-time prerendering.
  await connection();
  const documents = await listSharedAppwriteDocuments<ContentDocument>(appwriteCollections.activities, [Query.equal("status", "published")]);
  return documents.map(decodeActivity);
});

const loadCommunities = cache(async (): Promise<Community[]> => {
  await connection();
  const [documents, memberships] = await Promise.all([
    listSharedAppwriteDocuments<ContentDocument>(appwriteCollections.communities, [Query.equal("status", "published")]),
    listSharedAppwriteDocuments<{communityId: string; status: string}>(appwriteCollections.memberships, [Query.select(["communityId", "status"])]),
  ]);
  const counts = new Map<string, number>();
  for (const member of memberships) if (member.status === "active") counts.set(member.communityId, (counts.get(member.communityId) ?? 0) + 1);
  return documents.map(document => ({ ...decodeCommunity(document), membersCount: counts.get(document.$id) ?? 0 }));
});

const loadEvents = cache(async (): Promise<Event[]> => {
  await connection();
  const [documents, rsvps] = await Promise.all([
    listSharedAppwriteDocuments<ContentDocument>(appwriteCollections.events, [Query.equal("status", "published")]),
    listSharedAppwriteDocuments<{eventId: string; status: string}>(appwriteCollections.rsvps, [Query.select(["eventId", "status"])]),
  ]);
  const counts = new Map<string, number>();
  for (const rsvp of rsvps) if (rsvp.status === "confirmed") counts.set(rsvp.eventId, (counts.get(rsvp.eventId) ?? 0) + 1);
  return documents.map(document => ({ ...decodeEvent(document), attendeesCount: counts.get(document.$id) ?? 0 })).sort((a, b) => (a.startsAt ?? a.date).localeCompare(b.startsAt ?? b.date));
});

const loadPlaces = cache(async (): Promise<Place[]> => {
  await connection();
  const documents = await listSharedAppwriteDocuments<ContentDocument>(appwriteCollections.places, [Query.equal("status", "published")]);
  return documents.map(decodePlace);
});

export async function getActivities(): Promise<Activity[]> {
  return loadActivities();
}

export async function getActivityBySlug(slug: string): Promise<Activity | undefined> {
  return (await loadActivities()).find((activity) => activity.slug === slug);
}

export async function getCommunities(): Promise<Community[]> {
  return loadCommunities();
}

/**
 * Clubs this account registered that are waiting for the team's review: drafts it organizes. Server-only,
 * for the organizer's own workspace; public pages only ever list published clubs.
 */
export async function getClubsInReview(userId: string): Promise<Community[]> {
  await connection();
  const documents = await listAppwriteDocuments<ContentDocument>(appwriteCollections.communities, [Query.equal("status", "draft")]);
  return documents
    .filter(document => document.status === "draft" && organizerIdsOf(document).includes(userId))
    .map(document => ({ ...decodeCommunity(document), membersCount: 0 }));
}

export async function getFeaturedCommunities(): Promise<Community[]> {
  return (await loadCommunities()).filter((community) => community.featured);
}

export async function getCommunityBySlug(slug: string): Promise<Community | undefined> {
  return (await loadCommunities()).find((community) => community.slug === slug);
}

export async function getEvents(): Promise<Event[]> {
  return loadEvents();
}

/**
 * Server-only operational view. Unlike public discovery, this includes an organizer's draft and cancelled
 * records: every event they organize, and every event of a club they organize. Admins see all.
 */
const loadOrganizerEvents = cache(async (userId: string, admin: boolean): Promise<Event[]> => {
  await connection();
  const [allDocuments, rsvps, clubs] = await Promise.all([
    // Keep this compatible with already-provisioned projects; the organizer
    // attribute was optional before the operational panel existed.
    listAppwriteDocuments<ContentDocument>(appwriteCollections.events),
    listAppwriteDocuments<{eventId: string; status: string}>(appwriteCollections.rsvps, [Query.select(["eventId", "status"])]),
    admin ? null : allClubOrganizers(),
  ]);
  const documents = admin ? allDocuments : allDocuments.filter(document => runsEvent(userId, organizerIdsOf(document), clubs?.get(String(document.communitySlug))));
  const counts = new Map<string, number>();
  for (const rsvp of rsvps) if (rsvp.status === "confirmed") counts.set(rsvp.eventId, (counts.get(rsvp.eventId) ?? 0) + 1);
  return documents.map(document => ({ ...decodeEvent(document), organizerUserIds: organizerIdsOf(document), attendeesCount: counts.get(document.$id) ?? 0 }))
    // A turf slot is recorded as soon as someone opens it; it's the venue's to run once it's booked.
    .filter(event => !event.rental || event.attendeesCount > 0)
    .sort((a, b) => (a.startsAt ?? a.date).localeCompare(b.startsAt ?? b.date));
});

export async function getOrganizerEvents(userId: string, admin = false): Promise<Event[]> {
  return loadOrganizerEvents(userId, admin);
}

/** Upcoming published events, including turf slots; listings use getDirectory or drop `rental` ones. */
export async function getUpcomingEvents(): Promise<Event[]> {
  return (await loadEvents()).filter((event) => Date.parse(event.endsAt ?? `${event.date}T23:59:59+05:30`) > Date.now() && event.status === "published");
}

export async function getFeaturedEvents(): Promise<Event[]> {
  return (await getUpcomingEvents()).filter((event) => event.featured && !event.rental);
}

export async function getEventBySlug(slug: string): Promise<Event | undefined> {
  const listed = (await loadEvents()).find((event) => event.slug === slug);
  // A turf slot is opened and shown seconds later, often by an instance whose shared listing doesn't have it yet.
  if (listed || !/-\d{4}-\d{2}-\d{2}-\d{4}$/.test(slug)) return listed;
  const [document] = await listAppwriteDocuments<ContentDocument>(appwriteCollections.events, [Query.equal("slug", slug), Query.equal("status", "published")]);
  return document ? { ...decodeEvent(document), attendeesCount: 0 } : undefined;
}

export async function getEventById(id: string): Promise<Event | undefined> {
  return (await loadEvents()).find((event) => event.id === id);
}

/** One event in any status, read directly (no listing cache): for links that outlive publishing, like gift links. Attendee count not loaded. */
export async function getEventAnyStatus(id: string): Promise<Event | undefined> {
  const document = await getAppwriteDocument<ContentDocument>(appwriteCollections.events, id);
  return document ? { ...decodeEvent(document), attendeesCount: 0 } : undefined;
}

export async function getEventsByCommunity(communitySlug: string): Promise<Event[]> {
  return (await loadEvents()).filter((event) => event.communitySlug === communitySlug);
}

export async function getPlaces(): Promise<Place[]> {
  return loadPlaces();
}

export async function getPlaceBySlug(slug: string): Promise<Place | undefined> {
  return (await loadPlaces()).find((place) => place.slug === slug);
}

export interface DirectorySearchResults {
  activities: Activity[];
  communities: Community[];
  events: Event[];
  places: Place[];
}

export interface Directory {
  activities: Activity[];
  communities: Community[];
  events: Event[];
  places: Place[];
}

export async function getDirectory(): Promise<Directory> {
  const [directoryActivities, directoryCommunities, directoryEvents, directoryPlaces] = await Promise.all([
    loadActivities(), loadCommunities(), loadEvents(), loadPlaces(),
  ]);
  return { activities: directoryActivities, communities: directoryCommunities, events: directoryEvents.filter(event => !event.rental), places: directoryPlaces };
}

export async function searchDirectory(query: string): Promise<DirectorySearchResults> {
  const needle = query.trim().toLowerCase();
  if (!needle) return { activities: [], communities: [], events: [], places: [] };

  const directory = await getDirectory();
  const matches = (value: string | undefined) => value?.toLowerCase().includes(needle) ?? false;
  return {
    activities: directory.activities.filter((activity) => [activity.name, activity.description, activity.slug, ...(activity.tags ?? [])].some(matches)),
    communities: directory.communities.filter((community) => [community.name, community.tagline, community.description, community.category, community.baseLocation, ...community.meetingDays].some(matches)),
    events: directory.events.filter((event) => [event.title, event.description, event.category, event.communityName, event.venueName, event.sector, event.level].some(matches)),
    places: directory.places.filter((place) => [place.name, place.category, place.sector, place.address, place.description, ...place.amenities].some(matches)),
  };
}
