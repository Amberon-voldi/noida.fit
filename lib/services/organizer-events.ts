import "server-only";

import { randomBytes } from "node:crypto";
import { z } from "@/lib/zod";
import { ID } from "node-appwrite";
import { eventSlugTaken, getEventRecord, saveScopedEvent } from "@/lib/admin/content";
import { uploadListingImage } from "@/lib/admin/media";
import { indiaDateTime } from "@/lib/calendar";
import { getActivities, getClubsInReview, getCommunities, getOrganizerEvents, getPlaces } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { isMediaPath } from "@/lib/media";
import { eventRouteSchema, meetingPointSchema, routeLength } from "@/lib/content-schema";
import { paidPrice, parseEventPrice } from "@/lib/pricing";
import { MAX_REPEAT_SESSIONS, MAX_REPEAT_WEEKS, repeatDates, shiftInstant } from "@/lib/repeat";
import { assignTierIds, MAX_TICKET_TIERS, ticketTierInputSchema } from "@/lib/ticket-tiers";
import { allClubOrganizers, organizerIdsOf } from "@/lib/services/organizers";
import { isAdminUser, managesEvent } from "@/lib/services/participation";
import type { AuthUser } from "@/lib/auth";
import type { Community } from "@/types/community";
import type { Place } from "@/types/place";

type Actor = Pick<AuthUser, "id" | "labels">;

const text = (max: number, min = 0) => z.string().trim().min(min).max(max);
const clock = z.string().regex(/^(?:0?[1-9]|1[0-2]):[0-5]\d (AM|PM)$/, "Use a time like 06:30 AM");

/** The fields an organizer edits. Slug, club, other images, featured and demo flags stay with the team. */
export const organizerEventInputSchema = z.object({
  title: text(200, 2),
  description: text(12000, 20),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  startTime: clock,
  endTime: clock,
  venueSlug: text(120, 1),
  capacity: z.number().int().min(1).max(100000),
  price: text(30, 1).refine(value => parseEventPrice(value).kind !== "info", "Use FREE or an amount like ₹200"),
  level: text(100).optional(),
  distance: text(100).optional(),
  pace: text(200).optional(),
  routeOverview: text(2000).optional(),
  whatToBring: z.array(text(200, 1)).max(30).optional(),
  status: z.enum(["draft", "published", "cancelled"]),
  /** Sign-ups stay open until the end, and the check-in desk can register walk-ins. */
  lateSignup: z.boolean().optional(),
  /** Close sign-ups and gift claims at this time (ISO), before the end. "" or omitted: the usual time. */
  bookingClosesAt: z.union([z.literal(""), z.string().datetime({ offset: true })]).optional(),
  /** The banner: an image uploaded through /api/organizer/media, or "" to remove it. Omitted on edit: unchanged. */
  coverImageUrl: z.union([z.literal(""), z.string().refine(isMediaPath, "Upload the banner image again")]).optional(),
  /** Ticket types for a paid session; [] or omitted: one price. The session's price becomes the cheapest. */
  tiers: z.array(ticketTierInputSchema).max(MAX_TICKET_TIERS).optional(),
  /** Shown as "07:00 AM onwards". */
  openEnded: z.boolean().optional(),
  /** The exact meeting spot; null removes it. Omitted on edit: unchanged. */
  meetingPoint: meetingPointSchema.nullable().optional(),
  route: eventRouteSchema.transform(route => ({ polyline: route.polyline, distanceM: routeLength(route.polyline) })).nullable().optional(),
}).strict();
export const organizerEventCreateSchema = organizerEventInputSchema.extend({ communitySlug: text(120, 1) }).strict();
/** Repeat a new session weekly: on these weekdays (0 is Sunday), for this many weeks from its date. */
export const repeatSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1, "Pick at least one day").max(7),
  weeks: z.number().int().min(1).max(MAX_REPEAT_WEEKS),
}).strict();
export type OrganizerEventInput = z.infer<typeof organizerEventInputSchema>;

const published = <T extends { status?: string }>(item: T) => (item.status ?? "published") === "published";

/**
 * Clubs an organizer may schedule for: ones the team made them an organizer of, ones they already run an assigned
 * event for, and ones they registered that are still in review (status "draft": sessions there stay drafts until
 * the team publishes the club). Admins: every published club.
 */
export async function organizerClubs(user: Actor): Promise<Community[]> {
  const admin = isAdminUser(user);
  const [communities, events, owners, inReview] = await Promise.all([getCommunities(), getOrganizerEvents(user.id, admin), admin ? null : allClubOrganizers(), admin ? [] : getClubsInReview(user.id)]);
  if (admin) return communities;
  const run = new Set(events.map(event => event.communitySlug));
  return [...communities.filter(community => run.has(community.slug) || owners?.get(community.slug)?.includes(user.id)), ...inReview];
}

/** A club still in review cannot have public sessions yet: say so plainly instead of a generic reference error. */
export function clubInReview(club: Pick<Community, "status"> | undefined): boolean {
  return (club?.status ?? "published") !== "published";
}
const IN_REVIEW_MESSAGE = "Your club is still being reviewed by the NOIDA.FIT team. Save this session as a draft; you can publish it once the club is approved.";

export async function organizerVenues(): Promise<Place[]> {
  return (await getPlaces()).filter(published).sort((a, b) => a.name.localeCompare(b.name));
}

function schedule({ date, startTime, endTime, bookingClosesAt }: Pick<OrganizerEventInput, "date" | "startTime" | "endTime" | "bookingClosesAt">, extraDays = 0) {
  let start: Date, end: Date;
  try { start = indiaDateTime(date, startTime); end = new Date(indiaDateTime(date, endTime).getTime() + extraDays * 86_400_000); } catch { throw new HttpError(400, "INVALID_EVENT", "Pick a valid date and times"); }
  if (end <= start) throw new HttpError(400, "INVALID_EVENT", "The end time must be after the start time");
  if (bookingClosesAt && Date.parse(bookingClosesAt) >= end.getTime()) throw new HttpError(400, "INVALID_EVENT", "Close sign-ups before the session ends");
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}

function slugify(title: string, date: string): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "") || "session";
  return `${base}-${date}`;
}

function clean(input: OrganizerEventInput) {
  const optional = (value?: string) => value?.trim() ? value.trim() : undefined;
  let tiers: ReturnType<typeof assignTierIds> | undefined;
  if (input.tiers?.length && parseEventPrice(input.price).kind === "paid") {
    try { tiers = assignTierIds(input.tiers, () => randomBytes(3).toString("hex")); } catch (error) {
      throw new HttpError(400, "INVALID_EVENT", error instanceof Error && !(error instanceof z.ZodError) ? error.message : "Check the ticket types");
    }
  }
  return {
    title: input.title, description: input.description, date: input.date, startTime: input.startTime, endTime: input.endTime,
    capacity: input.capacity, status: input.status,
    // With ticket types, listings show the cheapest.
    price: tiers ? paidPrice(Math.min(...tiers.map(tier => tier.price))) : input.price,
    tiers,
    openEnded: input.openEnded === true ? true : undefined,
    level: optional(input.level), distance: optional(input.distance), pace: optional(input.pace), routeOverview: optional(input.routeOverview),
    whatToBring: input.whatToBring?.filter(Boolean),
    lateSignup: input.lateSignup === true ? true : undefined,
    bookingClosesAt: input.bookingClosesAt ? new Date(input.bookingClosesAt).toISOString() : undefined,
  };
}

async function venue(slug: string): Promise<Place> {
  const place = (await organizerVenues()).find(item => item.slug === slug);
  if (!place) throw new HttpError(400, "INVALID_EVENT", "Pick a venue from the list");
  return place;
}

/** Zod issues become one readable message instead of a generic "invalid input". */
async function readable<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      throw new HttpError(400, "INVALID_EVENT", `${issue?.path.join(".") || "Event"}: ${issue?.message ?? "invalid value"}`);
    }
    throw error;
  }
}

export interface CreatedEvents { id: string; slug: string; created: number; /** Dates of a weekly batch that could not be saved. */ failedDates: string[] }

export function createOrganizerEvent(user: Actor, value: unknown, repeat?: unknown): Promise<CreatedEvents> {
  return readable(() => create(user, value, repeat));
}

async function create(user: Actor, value: unknown, repeat?: unknown): Promise<CreatedEvents> {
  const input = organizerEventCreateSchema.parse(value);
  const weekly = repeat === undefined || repeat === null ? null : repeatSchema.parse(repeat);
  const dates = weekly ? repeatDates(input.date, weekly.days, weekly.weeks) : [input.date];
  if (!dates.length) throw new HttpError(400, "INVALID_EVENT", "Pick a valid date and days");
  if (dates.length > MAX_REPEAT_SESSIONS) throw new HttpError(400, "INVALID_EVENT", `That makes ${dates.length} sessions. Pick fewer days or weeks: up to ${MAX_REPEAT_SESSIONS} at a time`);
  const club = (await organizerClubs(user)).find(community => community.slug === input.communitySlug);
  if (!club) throw new HttpError(403, "ORGANIZER_REQUIRED", "You can only schedule sessions for clubs you organize");
  if (input.status === "published" && clubInReview(club)) throw new HttpError(409, "CLUB_IN_REVIEW", IN_REVIEW_MESSAGE);
  const [place, activities] = await Promise.all([venue(input.venueSlug), getActivities()]);
  const activityId = club.activityId ?? activities.find(activity => activity.slug === club.category)?.id;
  if (!activityId) throw new HttpError(409, "INVALID_EVENT", "This club has no activity set. Ask the NOIDA.FIT team to fix it.");

  const save = async (date: string) => {
    const session = { ...input, date, ...(input.bookingClosesAt ? { bookingClosesAt: shiftInstant(input.bookingClosesAt, input.date, date) } : {}) };
    let slug = slugify(session.title, date);
    if (await eventSlugTaken(slug)) slug = `${slug}-${randomBytes(2).toString("hex")}`;
    const saved = await saveScopedEvent({
      id: ID.unique(), slug, demo: false, featured: false, attendeesCount: 0,
      category: club.category, activityId, communitySlug: club.slug, communityName: club.name,
      ...(club.crestUrl ? { communityCrestUrl: club.crestUrl } : {}),
      venueSlug: place.slug, venueName: place.name, sector: place.sector,
      ...clean(session), ...schedule(session),
      ...(session.coverImageUrl ? { coverImageUrl: session.coverImageUrl } : {}),
      ...(session.meetingPoint ? { meetingPoint: session.meetingPoint } : {}),
      ...(session.route ? { route: session.route } : {}),
      organizerUserIds: [user.id],
    });
    return { id: saved.id, slug: String(saved.record.slug) };
  };

  // The first one alone: if the details are wrong it fails here, before anything is saved.
  const first = await save(dates[0]);
  const rest = dates.slice(1), failedDates: string[] = [];
  for (let index = 0; index < rest.length; index += 5) {
    const batch = rest.slice(index, index + 5);
    const results = await Promise.allSettled(batch.map(save));
    results.forEach((result, position) => {
      if (result.status === "fulfilled") return;
      failedDates.push(batch[position]);
      console.error("A weekly session could not be saved", batch[position], result.reason instanceof Error ? result.reason.message : "unknown error");
    });
  }
  return { ...first, created: dates.length - failedDates.length, failedDates };
}

/** An event banner from the organizer form. Only people who run a club, or admins, may upload. */
export async function uploadOrganizerBanner(user: Actor, file: unknown): Promise<{ path: string }> {
  if (!isAdminUser(user) && !(await organizerClubs(user)).length) throw new HttpError(403, "ORGANIZER_REQUIRED", "Only club organizers can upload event banners");
  const { path } = await uploadListingImage(file);
  return { path };
}

/** Loads an event the caller manages (one of its organizers, or an organizer of its club), for the edit form. */
export async function getManagedEventRecord(user: Actor, eventId: string) {
  const stored = await getEventRecord(eventId);
  if (!stored) throw new HttpError(404, "EVENT_NOT_FOUND", "Event was not found");
  const managed = await managesEvent(user, { organizerIds: organizerIdsOf(stored.record), communitySlug: String(stored.record.communitySlug ?? "") });
  if (!managed) throw new HttpError(403, "ORGANIZER_REQUIRED", "You do not manage this event");
  return stored;
}

export function updateOrganizerEvent(user: Actor, eventId: string, value: unknown, expectedUpdatedAt: unknown): Promise<{ id: string; slug: string }> {
  return readable(() => update(user, eventId, value, expectedUpdatedAt));
}

async function update(user: Actor, eventId: string, value: unknown, expectedUpdatedAt: unknown): Promise<{ id: string; slug: string }> {
  const input = organizerEventInputSchema.parse(value);
  if (typeof expectedUpdatedAt !== "string") throw new HttpError(409, "STALE_CONTENT", "Reload the event before saving");
  const stored = await getManagedEventRecord(user, eventId);
  if (stored.record.rental) throw new HttpError(409, "TURF_SLOT", "Turf slots are set by the venue’s turf hire times and prices, so they can’t be edited here.");
  // A venue hosting its own event has no club to review; saving still checks its host.
  if (input.status === "published" && stored.record.status !== "published" && stored.record.communitySlug !== stored.record.venueSlug && !(await getCommunities()).some(community => community.slug === stored.record.communitySlug)) {
    throw new HttpError(409, "CLUB_IN_REVIEW", IN_REVIEW_MESSAGE);
  }
  const place = input.venueSlug === stored.record.venueSlug
    ? { slug: String(stored.record.venueSlug), name: String(stored.record.venueName), sector: String(stored.record.sector) }
    : await venue(input.venueSlug);
  // An event over several days (a tournament) keeps its length: the form edits its first day, start and finish times.
  const lastDay = new Date(Date.parse(String(stored.record.endsAt)) + 330 * 60_000).toISOString().slice(0, 10);
  const extraDays = Math.max(0, Math.round((Date.parse(lastDay) - Date.parse(String(stored.record.date))) / 86_400_000)) || 0;
  // Start from the stored record so team-owned fields (slug, club, images, featured) survive untouched.
  const next: Record<string, unknown> = { ...stored.record, ...clean(input), venueSlug: place.slug, venueName: place.name, sector: place.sector, ...schedule(input, extraDays) };
  // Discount codes are managed on the dashboard (lib/services/event-coupons.ts); an edit keeps them as they are.
  for (const key of ["level", "distance", "pace", "routeOverview", "whatToBring", "lateSignup", "bookingClosesAt", "tiers", "openEnded"]) if (next[key] === undefined) delete next[key];
  // A banner the team set stays unless the organizer changed it.
  if (input.coverImageUrl) next.coverImageUrl = input.coverImageUrl;
  else if (input.coverImageUrl === "") delete next.coverImageUrl;
  if (input.meetingPoint) next.meetingPoint = input.meetingPoint;
  else if (input.meetingPoint === null) delete next.meetingPoint;
  if (input.route) next.route = input.route;
  else if (input.route === null) delete next.route;
  // The version the editor loaded, not the one just read: a concurrent save must not be overwritten.
  const saved = await saveScopedEvent(next, { updatedAt: expectedUpdatedAt });
  return { id: saved.id, slug: String(saved.record.slug) };
}

/** The organizer's recap photos for a session (uploaded through /api/organizer/media), shown on its page after it ends. */
export function setRecapPhotos(user: Actor, eventId: string, value: unknown): Promise<{ photos: string[] }> {
  return readable(async () => {
    const photos = z.array(z.string().refine(isMediaPath, "Upload the photo again")).max(24).parse(value);
    for (let attempt = 0; ; attempt += 1) {
      const stored = await getManagedEventRecord(user, eventId);
      const next: Record<string, unknown> = { ...stored.record, recapPhotos: [...new Set(photos)] };
      if (!photos.length) delete next.recapPhotos;
      try {
        await saveScopedEvent(next, { updatedAt: stored.updatedAt });
        return { photos: [...new Set(photos)] };
      } catch (error) {
        if (attempt === 0 && error instanceof HttpError && error.code === "STALE_CONTENT") continue;
        throw error;
      }
    }
  });
}
