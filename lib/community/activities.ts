import "server-only";

import { randomInt } from "node:crypto";
import { z } from "@/lib/zod";
import { appwriteCollections } from "@/lib/appwrite/config";
import { getAppwriteDocument } from "@/lib/appwrite/database";
import { getEventAnyStatus, getPlaces } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { checkInDocumentId, getUserRsvp } from "@/lib/services/participation";
import { DAY, HOUR, MINUTE, paginate, parseInput, rateLimit, sortBy, validation, type Page, type Viewer } from "@/lib/community/api";
import { requireFeature } from "@/lib/community/config";
import {
  boundsOf, encodePolyline, encodeRoute, recompute, routePoints, splitsOf, SPORTS, thin, trimRoute,
  type Bounds, type EncodedRoute, type RoutePoint, type RouteStats, type Sport,
} from "@/lib/community/geo";
import { canSeeActivity, canSeePerson, loadGraph, personRef, profileById, profileByUsername, profilesByIds, type Graph, type PersonRef, type ProfileRow } from "@/lib/community/people";
import { computePresence, type Presence, type PresenceEvent } from "@/lib/community/presence";
import { isMinor, readSettings, readSettingsMany, resolveSettings, VISIBILITIES, type StoredSettings, type Visibility } from "@/lib/community/settings";
import { deleteRow, getRow, keyId, listRows, listRowsIn, parseJson, Query, updateRow, createRow, type Doc } from "@/lib/community/store";
import { engagementFor, onActivityChanged, onActivityDeleted, emptyKudos, type KudosState } from "@/lib/community/hooks";
import type { Event } from "@/types/event";

export const MAX_ROUTE_POINTS = 5000;
export const MAX_UPLOAD_BYTES = 256 * 1024;

// ---- Wire types (docs § 1) ----

export interface ActivityEventLink {
  eventId: string; eventSlug: string; eventTitle: string; communitySlug: string; clubName: string;
  checkedIn: boolean; presence: Presence;
}
export interface ServerActivity {
  id: string;
  clientId?: string;
  owner: PersonRef;
  sport: Sport; title: string; visibility: Visibility;
  startedAt: string; endedAt: string;
  movingMs: number; distanceM: number; elevationGainM: number;
  /** Steps the phone counted, when it did (runs and walks). */
  steps?: number;
  route: EncodedRoute | null;
  routeTrimmed: boolean;
  bounds?: Bounds;
  splits?: { km: number; ms: number }[];
  link?: ActivityEventLink;
  sessionPostId?: string;
  kudos: KudosState; commentsCount: number;
  createdAt: string; updatedAt: string;
}
export type ActivitySummary = Omit<ServerActivity, "route" | "splits"> & { preview?: string };

// ---- Storage ----

interface ActivityMeta {
  client?: { movingMs: number; distanceM: number; elevationGainM: number };
  device?: { platform: string; appVersion: string; source: string };
  mocked?: boolean;
  /** 0–1, fixed per activity: the random extra 0–100 m cut beyond a privacy zone's edge. */
  trimSeed: number;
  tooFast?: number;
  steps?: number;
}
export interface ActivityRow {
  userId: string;
  clientId: string;
  sport: Sport;
  title: string;
  visibility: Visibility;
  startedAt: string;
  endedAt: string;
  movingMs: number;
  distanceM: number;
  elevationGainM: number;
  /** Steps the phone counted (runs and walks); null when it didn't count them. */
  steps?: number | null;
  /** The full EncodedRoute as JSON, or "" for none. Only ever sent trimmed to anyone but the owner. */
  route: string;
  eventId?: string | null;
  presence?: Presence | null;
  /** When the event link was made: session posts freeze a week after they're built. */
  linkedAt?: string | null;
  meta: string;
  createdAt: string;
  updatedAt: string;
}
export type ActivityDoc = Doc<ActivityRow>;

export const activityId = (userId: string, clientId: string) => keyId("act_", userId, clientId);

// ---- Validation ----

const routeSchema = z.object({
  polyline: z.string().min(1).max(60_000),
  times: z.array(z.number().int().min(0).max(86_400 + 600)).max(MAX_ROUTE_POINTS),
  alts: z.array(z.number().min(-1000).max(10_000).nullable()).max(MAX_ROUTE_POINTS).optional(),
}).strict();
const isoTime = z.string().datetime({ offset: true });

export const uploadSchema = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "8–64 letters, digits, - or _"),
  sport: z.enum(SPORTS as unknown as [Sport, ...Sport[]]),
  title: z.string().trim().min(1, "Add a title").max(80, "At most 80 characters"),
  visibility: z.enum(VISIBILITIES).optional(),
  startedAt: isoTime,
  endedAt: isoTime,
  movingMs: z.number().int().min(0).max(DAY),
  distanceM: z.number().min(0).max(1_000_000),
  elevationGainM: z.number().min(0).max(50_000),
  /** Steps from the phone's step counter, for runs and walks. */
  steps: z.number().int().min(0).max(300_000).optional(),
  route: routeSchema.nullable(),
  eventId: z.string().trim().min(1).max(36).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).optional(),
  device: z.object({ platform: z.enum(["ios", "android", "web"]), appVersion: z.string().max(40), source: z.enum(["background", "foreground"]) }).strict().optional(),
  flags: z.object({ mockedLocation: z.boolean().optional() }).strict().optional(),
}).strict();
export type ActivityUpload = z.infer<typeof uploadSchema>;

export const patchSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(80, "At most 80 characters").optional(),
  visibility: z.enum(VISIBILITIES).optional(),
  sport: z.enum(SPORTS as unknown as [Sport, ...Sport[]]).optional(),
  eventId: z.string().trim().min(1).max(36).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/).nullable().optional(),
}).strict();

/**
 * The phone's step count, if it's believable: runs and walks only, and no more than ~4 steps a second over the whole
 * activity (elite sprint cadence is under 4). Anything else is dropped rather than refused, so the run still uploads.
 */
function plausibleSteps(input: ActivityUpload, started: number, ended: number): number | null {
  if (input.steps === undefined || input.sport === "ride") return null;
  return input.steps <= Math.max(0, (ended - started) / 1000) * 4 ? input.steps : null;
}

const routeInvalid = (message = "The route didn’t read cleanly. Record it again or upload without it.") => new HttpError(400, "ROUTE_INVALID", message);

/** Times, limits and the route's arrays (400 VALIDATION, TOO_OLD or ROUTE_INVALID). */
function checkUpload(input: ActivityUpload, now: number): { started: number; ended: number; points: RoutePoint[] | null } {
  const started = Date.parse(input.startedAt), ended = Date.parse(input.endedAt);
  if (started < now - 30 * DAY) throw new HttpError(400, "TOO_OLD", "Activities older than 30 days can’t be uploaded.");
  if (started > now + 10 * MINUTE) throw validation({ startedAt: "This is in the future" });
  if (ended < started) throw validation({ endedAt: "Ends before it starts" });
  if (ended - started > DAY) throw validation({ endedAt: "An activity can last at most 24 hours" });
  if (input.movingMs > ended - started + MINUTE) throw validation({ movingMs: "Longer than the activity" });
  if (!input.route) return { started, ended, points: null };
  if (input.route.times.length > MAX_ROUTE_POINTS) throw routeInvalid("A route can have at most 5,000 points.");
  const points = routePoints(input.route, started);
  if (!points || !points.length) throw routeInvalid();
  if (input.route.times[input.route.times.length - 1] > (ended - started) / 1000 + 60) throw routeInvalid("The route’s times run past the end of the activity.");
  return { started, ended, points };
}

// ---- Linking (docs § 1, Linking) and presence ----

async function presenceEvent(event: Event): Promise<PresenceEvent> {
  const meeting = (event as Event & { meetingPoint?: { lat: number; lng: number } }).meetingPoint;
  const place = (await getPlaces().catch(() => [])).find(item => item.slug === event.venueSlug) as (Awaited<ReturnType<typeof getPlaces>>[number] & { geofenceRadiusM?: number }) | undefined;
  const centre = meeting && Number.isFinite(meeting.lat) && Number.isFinite(meeting.lng) ? { lat: meeting.lat, lng: meeting.lng } : place?.coordinates;
  return { startsAt: event.startsAt ?? `${event.date}T00:00:00+05:30`, endsAt: event.endsAt, openEnded: event.openEnded, centre, radiusM: place?.geofenceRadiusM };
}

/** The event to link, checked: the member held a confirmed spot, and the activity overlaps the session ± 2 h. */
async function linkableEvent(userId: string, eventId: string, started: number, ended: number): Promise<Event> {
  const event = await getEventAnyStatus(eventId).catch(() => undefined);
  if (!event || event.status === "draft") throw new HttpError(404, "EVENT_NOT_FOUND", "That session wasn’t found.");
  const rsvp = await getUserRsvp(event.id, userId).catch(() => null);
  if (rsvp?.status !== "confirmed") throw new HttpError(400, "LINK_INVALID", "You weren’t booked for that session.", undefined, { reason: "not_going" });
  const start = Date.parse(event.startsAt ?? ""), end = Date.parse(event.endsAt ?? event.startsAt ?? "");
  if (!Number.isFinite(start) || ended < start - 2 * HOUR || started > (Number.isFinite(end) ? end : start) + 2 * HOUR) {
    throw new HttpError(400, "LINK_INVALID", "This activity wasn’t recorded around that session’s time.", undefined, { reason: "time" });
  }
  return event;
}

function storedPoints(row: Pick<ActivityRow, "route" | "startedAt">): RoutePoint[] | null {
  const route = parseJson<EncodedRoute | null>(row.route, null);
  return route ? routePoints(route, Date.parse(row.startedAt)) : null;
}

async function presenceFor(row: Pick<ActivityRow, "sport" | "route" | "startedAt" | "endedAt" | "meta">, event: Event | null): Promise<Presence> {
  const meta = parseJson<ActivityMeta>(row.meta, { trimSeed: 0 });
  return computePresence({
    sport: row.sport, linked: Boolean(event), mocked: meta.mocked === true, points: storedPoints(row),
    stats: { tooFast: meta.tooFast ?? 0, steps: meta.steps ?? 0 },
    activity: { startedAt: Date.parse(row.startedAt), endedAt: Date.parse(row.endedAt) },
  }, event ? await presenceEvent(event) : null);
}

// ---- Shaping for a viewer ----

export interface ViewContext {
  graph: Graph;
  profiles: Map<string, ProfileRow>;
  settings: Map<string, StoredSettings>;
  /** The feed: routes are always the trimmed preview, the owner's own included. */
  trimAll?: boolean;
}

export async function viewContext(viewerId: string | null, ownerIds: string[], graph?: Graph): Promise<ViewContext> {
  const [loaded, profiles, settings] = await Promise.all([graph ?? loadGraph(viewerId), profilesByIds(ownerIds), readSettingsMany(ownerIds)]);
  return { graph: loaded, profiles, settings };
}

export function visibleTo(ctx: ViewContext, row: ActivityDoc): boolean {
  const owner = ctx.profiles.get(row.userId);
  if (!owner) return false;
  return canSeeActivity(ctx.graph, row, owner, isMinor(ctx.settings.get(row.userId) ?? {}));
}

interface Shaped { route: EncodedRoute | null; trimmed: boolean; points: RoutePoint[] }

/** The route the viewer may get: the owner's full route; everyone else's trimmed by zones and the 200 m ends; none for minors. */
function routeFor(ctx: ViewContext, row: ActivityDoc): Shaped {
  const points = storedPoints(row);
  if (!points) return { route: null, trimmed: false, points: [] };
  if (ctx.graph.viewerId === row.userId && !ctx.trimAll) return { route: encodeRoute(points, Date.parse(row.startedAt)), trimmed: false, points };
  const stored = ctx.settings.get(row.userId) ?? {};
  if (isMinor(stored) && ctx.graph.viewerId !== row.userId) return { route: null, trimmed: true, points: [] };
  const meta = parseJson<ActivityMeta>(row.meta, { trimSeed: 0 });
  const trimmed = trimRoute(points, stored.privacyZones ?? [], Math.max(0, Math.min(1, meta.trimSeed)) * 100);
  return { route: trimmed.length >= 2 ? encodeRoute(trimmed, Date.parse(row.startedAt)) : null, trimmed: true, points: trimmed.length >= 2 ? trimmed : [] };
}

async function linksFor(rows: ActivityDoc[]): Promise<Map<string, ActivityEventLink>> {
  const linked = rows.filter(row => row.eventId);
  const events = new Map<string, Event | undefined>();
  await Promise.all([...new Set(linked.map(row => row.eventId!))].map(async id => events.set(id, await getEventAnyStatus(id).catch(() => undefined))));
  const out = new Map<string, ActivityEventLink>();
  await Promise.all(linked.map(async row => {
    const event = events.get(row.eventId!);
    if (!event) return;
    const checkin = await getAppwriteDocument(appwriteCollections.checkins, checkInDocumentId(event.id, row.userId)).catch(() => null);
    out.set(row.$id, {
      eventId: event.id, eventSlug: event.slug, eventTitle: event.title, communitySlug: event.communitySlug, clubName: event.communityName,
      checkedIn: Boolean(checkin), presence: row.presence ?? "ineligible",
    });
  }));
  return out;
}

export async function shapeActivities(ctx: ViewContext, rows: ActivityDoc[], form: "full" | "summary"): Promise<(ServerActivity | ActivitySummary)[]> {
  const [links, engagement] = await Promise.all([linksFor(rows), engagementFor("activity", rows, ctx.graph)]);
  return rows.flatMap(row => {
    const owner = ctx.profiles.get(row.userId);
    if (!owner) return [];
    const mine = ctx.graph.viewerId === row.userId;
    const shaped = routeFor(ctx, row);
    const extra = engagement.get(row.$id);
    const base = {
      id: row.$id,
      ...(mine ? { clientId: row.clientId } : {}),
      owner: personRef(owner),
      sport: row.sport, title: row.title,
      visibility: effectiveVisibility(row, ctx),
      startedAt: row.startedAt, endedAt: row.endedAt,
      movingMs: row.movingMs, distanceM: row.distanceM, elevationGainM: row.elevationGainM,
      ...(typeof row.steps === "number" ? { steps: row.steps } : {}),
      routeTrimmed: shaped.trimmed,
      ...(shaped.points.length ? { bounds: boundsOf(shaped.points) } : {}),
      ...(links.get(row.$id) ? { link: links.get(row.$id) } : {}),
      ...(extra?.sessionPostId ? { sessionPostId: extra.sessionPostId } : {}),
      kudos: extra?.kudos ?? emptyKudos(),
      commentsCount: extra?.commentsCount ?? 0,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
    };
    if (form === "summary") return [{ ...base, ...(shaped.points.length >= 2 ? { preview: encodePolyline(thin(shaped.points, 100)) } : {}) }];
    return [{ ...base, route: shaped.route, ...(shaped.points.length >= 2 ? { splits: splitsOf(shaped.points) } : {}) }];
  });
}

function effectiveVisibility(row: ActivityDoc, ctx: ViewContext): Visibility {
  return isMinor(ctx.settings.get(row.userId) ?? {}) && row.visibility === "everyone" ? "followers" : row.visibility;
}

async function shapeOne(viewerId: string | null, row: ActivityDoc, graph?: Graph): Promise<ServerActivity> {
  const ctx = await viewContext(viewerId, [row.userId], graph);
  return (await shapeActivities(ctx, [row], "full"))[0] as ServerActivity;
}

// ---- Operations ----

const notFound = () => new HttpError(404, "NOT_FOUND", "That activity isn’t available.");

export async function getActivityRow(id: string): Promise<ActivityDoc | null> {
  if (!/^act_[A-Za-z0-9]{8,32}$/.test(id)) return null;
  return getRow<ActivityRow>("activities", id);
}

/** POST /api/app/activities: idempotent on (member, clientId); a replay returns the stored copy. */
export async function uploadActivity(viewer: Viewer, value: unknown, now = Date.now()): Promise<{ activity: ServerActivity; created: boolean }> {
  requireFeature("activities");
  const input = parseInput(uploadSchema, value);
  const id = activityId(viewer.id, input.clientId);
  const existing = await getRow<ActivityRow>("activities", id);
  if (existing) return { activity: await shapeOne(viewer.id, existing), created: false };
  rateLimit("activity-upload", viewer.id, 50, HOUR, now);
  const { started, ended, points } = checkUpload(input, now);
  const stats: RouteStats | null = points ? recompute(points, input.sport) : null;
  if (stats && input.distanceM > 0 && Math.abs(stats.distanceM - input.distanceM) / Math.max(input.distanceM, 1) > 0.1) {
    console.info("[Community] Activity distance recomputed", { client: Math.round(input.distanceM), server: stats.distanceM });
  }
  const stored = await readSettings(viewer.id);
  const profile = await profileById(viewer.id);
  const settings = resolveSettings(stored, profile?.visibility);
  let visibility = input.visibility ?? settings.defaultActivityVisibility;
  if (isMinor(stored) && visibility === "everyone") visibility = "followers";
  const event = input.eventId ? await linkableEvent(viewer.id, input.eventId, started, ended) : null;
  const meta: ActivityMeta = {
    client: { movingMs: input.movingMs, distanceM: Math.round(input.distanceM), elevationGainM: Math.round(input.elevationGainM) },
    ...(input.device ? { device: input.device } : {}),
    ...(input.flags?.mockedLocation ? { mocked: true } : {}),
    trimSeed: randomInt(0, 1_000_000) / 1_000_000,
    ...(stats ? { tooFast: stats.tooFast, steps: stats.steps } : {}),
  };
  const at = new Date(now).toISOString();
  const row: ActivityRow = {
    userId: viewer.id, clientId: input.clientId, sport: input.sport, title: input.title, visibility,
    startedAt: new Date(started).toISOString(), endedAt: new Date(ended).toISOString(),
    // Without a route the server has nothing to recompute from: the client's figures stand.
    movingMs: stats ? stats.movingMs : input.movingMs,
    distanceM: stats ? stats.distanceM : Math.round(input.distanceM),
    elevationGainM: stats ? stats.elevationGainM : Math.round(input.elevationGainM),
    steps: plausibleSteps(input, started, ended),
    route: points ? JSON.stringify(encodeRoute(points, started)) : "",
    eventId: event?.id ?? null, presence: null, linkedAt: event ? at : null,
    meta: JSON.stringify(meta), createdAt: at, updatedAt: at,
  };
  if (event) row.presence = await presenceFor(row, event);
  const { row: saved, created } = await createRow<ActivityRow>("activities", id, row);
  if (created) await onActivityChanged(saved, null);
  return { activity: await shapeOne(viewer.id, saved), created };
}

/** GET /api/app/activities: mine, newest first. */
export async function listMyActivities(viewer: Viewer, cursor: string | null, limit: number): Promise<Page<ActivitySummary>> {
  requireFeature("activities");
  const rows = await listRows<ActivityRow>("activities", [Query.equal("userId", viewer.id)]);
  return pageOf(viewer.id, rows, cursor, limit);
}

async function pageOf(viewerId: string | null, rows: ActivityDoc[], cursor: string | null, limit: number, graph?: Graph): Promise<Page<ActivitySummary>> {
  const sorted = sortBy(rows, row => row.startedAt, row => row.$id);
  const page = paginate(sorted, row => row.startedAt, row => row.$id, cursor, limit);
  const ctx = await viewContext(viewerId, [...new Set(page.items.map(row => row.userId))], graph);
  return { items: await shapeActivities(ctx, page.items, "summary") as ActivitySummary[], nextCursor: page.nextCursor };
}

/** GET /api/app/activities/{id}: the owner, or anyone the visibility rules allow (others: NOT_FOUND). */
export async function getActivity(viewer: Viewer | null, id: string): Promise<ServerActivity> {
  requireFeature("activities");
  const row = await getActivityRow(id);
  if (!row) throw notFound();
  const ctx = await viewContext(viewer?.id ?? null, [row.userId]);
  if (!visibleTo(ctx, row)) throw notFound();
  return (await shapeActivities(ctx, [row], "full"))[0] as ServerActivity;
}

async function ownRow(viewer: Viewer, id: string): Promise<ActivityDoc> {
  const row = await getActivityRow(id);
  if (!row || row.userId !== viewer.id) throw notFound();
  return row;
}

/** PATCH /api/app/activities/{id}: title, visibility, sport (stats recomputed) and the event link (presence re-run). */
export async function updateActivity(viewer: Viewer, id: string, value: unknown): Promise<ServerActivity> {
  requireFeature("activities");
  const input = parseInput(patchSchema, value);
  const row = await ownRow(viewer, id);
  const change: Partial<ActivityRow> = {};
  if (input.title !== undefined) change.title = input.title;
  if (input.visibility !== undefined) {
    change.visibility = isMinor(await readSettings(viewer.id)) && input.visibility === "everyone" ? "followers" : input.visibility;
  }
  const sport = input.sport ?? row.sport;
  if (input.sport !== undefined && input.sport !== row.sport) {
    change.sport = input.sport;
    const points = storedPoints(row);
    if (points) {
      const stats = recompute(points, input.sport);
      Object.assign(change, { movingMs: stats.movingMs, distanceM: stats.distanceM, elevationGainM: stats.elevationGainM, meta: JSON.stringify({ ...parseJson<ActivityMeta>(row.meta, { trimSeed: 0 }), tooFast: stats.tooFast, steps: stats.steps }) });
    }
  }
  const next = { ...row, ...change, sport } as ActivityDoc;
  if (input.eventId === null) Object.assign(change, { eventId: null, presence: null, linkedAt: null });
  else if (input.eventId !== undefined || (change.sport && row.eventId)) {
    const eventId = input.eventId ?? row.eventId!;
    const event = await linkableEvent(viewer.id, eventId, Date.parse(row.startedAt), Date.parse(row.endedAt));
    Object.assign(change, { eventId: event.id, presence: await presenceFor(next, event), ...(event.id !== row.eventId ? { linkedAt: new Date().toISOString() } : {}) });
  }
  if (!Object.keys(change).length) return shapeOne(viewer.id, row);
  const saved = await updateRow<ActivityRow>("activities", row.$id, { ...change, updatedAt: new Date().toISOString() });
  await onActivityChanged(saved, row);
  return shapeOne(viewer.id, saved);
}

/** DELETE /api/app/activities/{id}: a hard delete of the route and stats, and of its kudos and comments. */
export async function deleteActivity(viewer: Viewer, id: string): Promise<{ deleted: true; id: string }> {
  requireFeature("activities");
  const row = await ownRow(viewer, id);
  await deleteRow("activities", row.$id);
  await onActivityDeleted(row);
  return { deleted: true, id: row.$id };
}

/** GET /api/app/people/{username}/activities: only what the viewer may see; private profiles and blocks are NOT_FOUND. */
export async function listPersonActivities(viewer: Viewer | null, username: string, cursor: string | null, limit: number): Promise<Page<ActivitySummary>> {
  requireFeature("activities");
  const owner = await profileByUsername(username);
  const graph = await loadGraph(viewer?.id ?? null);
  if (!owner || !canSeePerson(graph, owner)) throw new HttpError(404, "NOT_FOUND", "That profile isn’t available.");
  const rows = await listRows<ActivityRow>("activities", [Query.equal("userId", owner.userId)]);
  const ctx = await viewContext(viewer?.id ?? null, [owner.userId], graph);
  return pageOf(viewer?.id ?? null, rows.filter(row => visibleTo(ctx, row)), cursor, limit, graph);
}

/** Every activity linked to these events (session posts, challenges, the organizer's presence hints). */
export async function activitiesForEvents(eventIds: string[]): Promise<ActivityDoc[]> {
  if (!eventIds.length) return [];
  return listRowsIn<ActivityRow>("activities", "eventId", eventIds);
}

/** Deletes every activity a member owns (account deletion: raw routes go with the account). */
export async function deleteAllActivities(userId: string): Promise<number> {
  const rows = await listRows<ActivityRow>("activities", [Query.equal("userId", userId)]);
  for (const row of rows) {
    await deleteRow("activities", row.$id);
    await onActivityDeleted(row);
  }
  return rows.length;
}
