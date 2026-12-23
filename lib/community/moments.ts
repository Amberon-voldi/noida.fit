import "server-only";

import { z } from "@/lib/zod";
import { getPlaces } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { AUDIO_MAX_BYTES, MEDIA_MAX_BYTES, sniffAudioType, sniffImageType } from "@/lib/media";
import { deleteS3Private, getS3Private, isS3Media, putS3Private, readStagedUpload } from "@/lib/media-s3";
import { HOUR, paginate, parseInput, rateLimit, sortBy, type Page, type Viewer } from "@/lib/community/api";
import { requireFeature } from "@/lib/community/config";
import { metresBetween } from "@/lib/community/geo";
import { loadGraph, personRef, profilesByIds, type Graph, type PersonRef } from "@/lib/community/people";
import { isMinor, readSettings, readSettingsMany, type PrivacyZone } from "@/lib/community/settings";
import { createRow, deleteRow, getRow, keyId, listRows, listRowsIn, Query, type Doc } from "@/lib/community/store";

/**
 * Moments: a photo, a voice note or a few words, pinned where the member stood when they dropped it, like a story.
 * The people who follow them (approved follows: every follow is a request) see it for a week; so does every signed-in
 * member when the author's profile is public, on the map where it was dropped. Its author keeps it as their own
 * archive. "Only me" moments (from earlier versions) are never shown to anyone else. The spot is left out for everyone
 * but the author when it falls in one of their privacy zones (and such a moment isn't on the map). Minors and adults
 * never see each other's moments. Photo and voice note are private S3 objects, served only
 * through /api/app/moments/{id}/photo|audio to someone allowed to see the moment.
 */
export interface MomentRow {
  userId: string; clientId: string; body?: string | null; hasPhoto?: boolean; photoType?: string | null; hasAudio?: boolean; audioMs?: number | null;
  lat: number; lng: number; placeSlug?: string | null; placeName?: string | null; recordingStartedAt?: string | null;
  audience: "followers" | "only_me"; createdAt: string; expiresAt: string; hidden?: boolean;
}
export type MomentDoc = Doc<MomentRow>;
interface MomentViewRow { momentId: string; viewerId: string; ownerId: string; at: string }

export interface Moment {
  id: string; author: PersonRef; text?: string; photo?: string; audio?: string; audioMs?: number;
  /** Null for viewers when the spot is in one of the author's privacy zones. */
  at: { lat: number; lng: number } | null;
  placeSlug?: string; placeName?: string; createdAt: string; expiresAt: string; audience: "followers" | "only_me";
  mine: boolean; seen: boolean;
  /** The author's own only. */
  recordingStartedAt?: number; viewsCount?: number;
}

export const MOMENT_DAYS = 7;
const MOMENT_MS = MOMENT_DAYS * 24 * HOUR;
const MAX_ACCURACY_M = 100;
const notFound = () => new HttpError(404, "NOT_FOUND", "This moment isn’t available.");
export const isMomentId = (id: string) => /^mo_[A-Za-z0-9]{8,33}$/.test(id);
const mediaName = (id: string, kind: "photo" | "audio") => `moments/${id}/${kind}`;

export const momentSchema = z.object({
  clientId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  text: z.string().trim().max(280, "At most 280 characters").default(""),
  photoUpload: z.string().optional(),
  audioUpload: z.string().optional(),
  audioMs: z.number().int().min(0).max(120_000).optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  /** The GPS fix's accuracy: a rough fix isn't "where you are". */
  accuracyM: z.number().min(0).max(MAX_ACCURACY_M, "Your location isn’t precise enough yet. Try again in a few seconds."),
  placeSlug: z.string().trim().max(120).optional(),
  recordingStartedAt: z.number().int().positive().optional(),
  /** When it was dropped (a moment saved offline, or from before moments reached the server); never the future. */
  createdAt: z.string().datetime().optional(),
  audience: z.enum(["followers", "only_me"]).default("followers"),
}).strict().refine(input => input.text.length > 0 || input.photoUpload || input.audioUpload, { message: "Add a photo, a voice note or a few words", path: ["text"] });

const inZone = (zones: PrivacyZone[], at: { lat: number; lng: number }) => zones.some(zone => metresBetween(zone, at) <= zone.radiusM);

/**
 * Whether the viewer may see this moment now. Authors always see their own; followers see shared ones; everyone else
 * only a public author's (`publicTo`: the author is public and of the viewer's age group).
 */
function visible(graph: Graph, row: MomentDoc, now: number, publicTo = false): boolean {
  if (row.hidden) return false;
  if (graph.viewerId === row.userId) return true;
  if (row.audience !== "followers" || graph.blocked.has(row.userId) || Date.parse(row.expiresAt) <= now) return false;
  return graph.following.has(row.userId) || publicTo;
}

/** Authors whose moments are public to this viewer: public profiles, same age group (minors only with minors). */
async function publicAuthors(viewerId: string, userIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds)].filter(id => id !== viewerId);
  if (!ids.length) return new Set();
  const [profiles, settings, me] = await Promise.all([profilesByIds(ids), readSettingsMany(ids), readSettings(viewerId)]);
  const minor = isMinor(me);
  return new Set(ids.filter(id => profiles.get(id)?.visibility === "public" && isMinor(settings.get(id) ?? {}) === minor));
}

async function shape(viewer: Viewer, rows: MomentDoc[]): Promise<Moment[]> {
  if (!rows.length) return [];
  const owners = [...new Set(rows.map(row => row.userId))];
  const ids = rows.map(row => row.$id);
  const mineIds = rows.filter(row => row.userId === viewer.id).map(row => row.$id);
  const [profiles, settings, seenRows, viewRows] = await Promise.all([
    profilesByIds(owners),
    readSettingsMany(owners.filter(id => id !== viewer.id)),
    listRowsIn<MomentViewRow>("momentViews", "momentId", ids, [Query.equal("viewerId", viewer.id)]),
    mineIds.length ? listRowsIn<MomentViewRow>("momentViews", "momentId", mineIds) : Promise.resolve([] as Doc<MomentViewRow>[]),
  ]);
  const seen = new Set(seenRows.map(row => row.momentId));
  const views = new Map<string, number>();
  for (const row of viewRows) if (row.viewerId !== viewer.id) views.set(row.momentId, (views.get(row.momentId) ?? 0) + 1);
  return rows.flatMap(row => {
    const author = profiles.get(row.userId);
    if (!author) return [];
    const mine = row.userId === viewer.id;
    const at = { lat: row.lat, lng: row.lng };
    const hideSpot = !mine && inZone(settings.get(row.userId)?.privacyZones ?? [], at);
    return [{
      id: row.$id, author: personRef(author), ...(row.body ? { text: row.body } : {}),
      ...(row.hasPhoto ? { photo: `/api/app/moments/${row.$id}/photo` } : {}),
      ...(row.hasAudio ? { audio: `/api/app/moments/${row.$id}/audio`, ...(row.audioMs ? { audioMs: row.audioMs } : {}) } : {}),
      at: hideSpot ? null : at, ...(row.placeSlug && !hideSpot ? { placeSlug: row.placeSlug, placeName: row.placeName ?? undefined } : {}),
      createdAt: row.createdAt, expiresAt: row.expiresAt, audience: row.audience, mine, seen: mine || seen.has(row.$id),
      ...(mine ? { viewsCount: views.get(row.$id) ?? 0, ...(row.recordingStartedAt ? { recordingStartedAt: Number(row.recordingStartedAt) } : {}) } : {}),
    } satisfies Moment];
  });
}

async function readStaged(viewer: Viewer, upload: string, kind: "photo" | "audio"): Promise<{ bytes: Uint8Array; type: string }> {
  const blob = await readStagedUpload(viewer.id, upload);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (kind === "photo") {
    const type = bytes.byteLength <= MEDIA_MAX_BYTES ? sniffImageType(bytes) : null;
    if (!type) throw new HttpError(415, "MEDIA_TYPE_UNSUPPORTED", "That photo couldn’t be read. Take it again.");
    return { bytes, type };
  }
  const type = bytes.byteLength <= AUDIO_MAX_BYTES ? sniffAudioType(bytes) : null;
  if (!type) throw new HttpError(415, "MEDIA_TYPE_UNSUPPORTED", "That voice note couldn’t be read. Record it again.");
  return { bytes, type };
}

/** POST /api/app/moments: idempotent on (member, clientId), so a retried send returns the same moment. */
export async function createMoment(viewer: Viewer, value: unknown, now = Date.now()): Promise<{ moment: Moment; created: boolean }> {
  requireFeature("moments");
  const input = parseInput(momentSchema, value);
  const id = keyId("mo_", viewer.id, input.clientId);
  let row = await getRow<MomentRow>("moments", id);
  let created = false;
  if (!row) {
    rateLimit("moment", viewer.id, 30, HOUR);
    if ((input.photoUpload || input.audioUpload) && !isS3Media()) throw new HttpError(503, "FEATURE_OFF", "Photos and voice notes in moments aren’t switched on yet.");
    const createdAt = input.createdAt ? Math.min(Date.parse(input.createdAt), now) : now;
    if (createdAt < now - 365 * 24 * HOUR) throw new HttpError(400, "VALIDATION", "That moment is too old to save.");
    const place = input.placeSlug ? (await getPlaces().catch(() => [])).find(item => item.slug === input.placeSlug) : undefined;
    const photo = input.photoUpload ? await readStaged(viewer, input.photoUpload, "photo") : null;
    const audio = input.audioUpload ? await readStaged(viewer, input.audioUpload, "audio") : null;
    if (photo) await putS3Private(mediaName(id, "photo"), photo.bytes, photo.type);
    if (audio) await putS3Private(mediaName(id, "audio"), audio.bytes, audio.type);
    const result = await createRow<MomentRow>("moments", id, {
      userId: viewer.id, clientId: input.clientId, body: input.text || null, hasPhoto: Boolean(photo), photoType: photo?.type ?? null,
      hasAudio: Boolean(audio), audioMs: audio ? input.audioMs ?? null : null, lat: input.lat, lng: input.lng,
      placeSlug: place?.slug ?? null, placeName: place?.name ?? null, recordingStartedAt: input.recordingStartedAt ? String(input.recordingStartedAt) : null,
      audience: input.audience, createdAt: new Date(createdAt).toISOString(), expiresAt: new Date(createdAt + MOMENT_MS).toISOString(), hidden: false,
    });
    row = result.row;
    created = result.created;
  }
  const [moment] = await shape(viewer, [row]);
  if (!moment) throw new HttpError(409, "PROFILE_REQUIRED", "Finish your profile before sharing moments.");
  return { moment, created };
}

/**
 * GET /api/app/moments: my live moments, and the live moments of people I follow, grouped by person: people with
 * something unseen first, then the most recent.
 */
export async function momentsFeed(viewer: Viewer, now = Date.now()): Promise<{ mine: Moment[]; people: { person: PersonRef; moments: Moment[]; allSeen: boolean }[] }> {
  requireFeature("moments");
  const graph = await loadGraph(viewer.id);
  const nowIso = new Date(now).toISOString();
  const following = [...graph.following].filter(id => !graph.blocked.has(id));
  const rows = await listRowsIn<MomentRow>("moments", "userId", [viewer.id, ...following], [Query.greaterThan("expiresAt", nowIso)]);
  const live = sortBy(rows.filter(row => visible(graph, row, now)), row => row.createdAt, row => row.$id, "asc");
  const shaped = await shape(viewer, live);
  const groups = new Map<string, Moment[]>();
  for (const moment of shaped) if (!moment.mine) groups.set(moment.author.username, [...(groups.get(moment.author.username) ?? []), moment]);
  const people = [...groups.values()].map(moments => ({ person: moments[0].author, moments, allSeen: moments.every(moment => moment.seen) }))
    .sort((a, b) => Number(a.allSeen) - Number(b.allSeen) || b.moments[b.moments.length - 1].createdAt.localeCompare(a.moments[a.moments.length - 1].createdAt));
  return { mine: shaped.filter(moment => moment.mine), people };
}

const bboxSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90), z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .refine(([w, s, e, n]) => w < e && s < n && e - w <= 2 && n - s <= 2, "Zoom in a little");

/**
 * GET /api/app/moments/nearby?bbox=w,s,e,n: live moments on this part of the map from public profiles (and people I
 * follow), grouped by person like the stories row. Never a spot inside its author's privacy zone. At most 300.
 */
export async function nearbyMoments(viewer: Viewer, bbox: string | null, now = Date.now()): Promise<{ people: { person: PersonRef; moments: Moment[]; allSeen: boolean }[] }> {
  requireFeature("moments");
  const [west, south, east, north] = parseInput(bboxSchema, (bbox ?? "").split(",").map(Number));
  const rows = await listRows<MomentRow>("moments", [
    Query.greaterThan("expiresAt", new Date(now).toISOString()), Query.equal("audience", "followers"),
    Query.greaterThanEqual("lat", south), Query.lessThanEqual("lat", north), Query.greaterThanEqual("lng", west), Query.lessThanEqual("lng", east),
    Query.orderDesc("createdAt"), Query.limit(300),
  ]);
  const graph = await loadGraph(viewer.id);
  const open = await publicAuthors(viewer.id, rows.filter(row => !graph.following.has(row.userId)).map(row => row.userId));
  const zones = await readSettingsMany([...new Set(rows.map(row => row.userId))]);
  const live = rows.filter(row => row.userId !== viewer.id && visible(graph, row, now, open.has(row.userId)) && !inZone(zones.get(row.userId)?.privacyZones ?? [], row));
  const shaped = await shape(viewer, sortBy(live, row => row.createdAt, row => row.$id, "asc"));
  const groups = new Map<string, Moment[]>();
  for (const moment of shaped) groups.set(moment.author.username, [...(groups.get(moment.author.username) ?? []), moment]);
  return { people: [...groups.values()].map(moments => ({ person: moments[0].author, moments, allSeen: moments.every(moment => moment.seen) })) };
}

/** GET /api/app/moments/archive: every moment I've dropped, newest first (the server copy of my moments). */
export async function momentArchive(viewer: Viewer, cursor: string | null, limit: number): Promise<Page<Moment>> {
  requireFeature("moments");
  const rows = (await listRows<MomentRow>("moments", [Query.equal("userId", viewer.id)])).filter(row => !row.hidden);
  const page = paginate(sortBy(rows, row => row.createdAt, row => row.$id), row => row.createdAt, row => row.$id, cursor, limit);
  return { items: await shape(viewer, page.items), nextCursor: page.nextCursor };
}

async function readable(viewer: Viewer, id: string, now = Date.now()): Promise<{ row: MomentDoc; graph: Graph }> {
  requireFeature("moments");
  const row = isMomentId(id) ? await getRow<MomentRow>("moments", id) : null;
  if (!row) throw notFound();
  const graph = await loadGraph(viewer.id);
  const open = !graph.following.has(row.userId) && row.userId !== viewer.id ? (await publicAuthors(viewer.id, [row.userId])).has(row.userId) : false;
  if (!visible(graph, row, now, open)) throw notFound();
  return { row, graph };
}

/** The photo or voice note of a moment the viewer may see. */
export async function momentMedia(viewer: Viewer, id: string, kind: "photo" | "audio"): Promise<{ bytes: ArrayBuffer; type: string }> {
  const { row } = await readable(viewer, id);
  if (kind === "photo" ? !row.hasPhoto : !row.hasAudio) throw notFound();
  const bytes = await getS3Private(mediaName(row.$id, kind));
  if (!bytes) throw notFound();
  return { bytes, type: kind === "photo" ? row.photoType || "image/jpeg" : "audio/mp4" };
}

/** POST /api/app/moments/{id}/view: the viewer saw it (once per person; never counted for the author). */
export async function viewMoment(viewer: Viewer, id: string): Promise<{ seen: true }> {
  const { row } = await readable(viewer, id);
  if (row.userId !== viewer.id) {
    await createRow<MomentViewRow>("momentViews", keyId("mv_", row.$id, viewer.id), { momentId: row.$id, viewerId: viewer.id, ownerId: row.userId, at: new Date().toISOString() });
  }
  return { seen: true };
}

/** GET /api/app/moments/{id}/viewers: who saw my moment, most recent first (blocked people left out). */
export async function momentViewers(viewer: Viewer, id: string): Promise<{ viewers: (PersonRef & { at: string })[] }> {
  const { row, graph } = await readable(viewer, id);
  if (row.userId !== viewer.id) throw new HttpError(403, "FORBIDDEN", "Only its author can see who viewed a moment.");
  const views = (await listRows<MomentViewRow>("momentViews", [Query.equal("momentId", row.$id)])).filter(view => !graph.blocked.has(view.viewerId));
  const profiles = await profilesByIds(views.map(view => view.viewerId));
  return {
    viewers: sortBy(views, view => view.at, view => view.$id).flatMap(view => {
      const profile = profiles.get(view.viewerId);
      return profile ? [{ ...personRef(profile), at: view.at }] : [];
    }),
  };
}

/** DELETE /api/app/moments/{id}: the author's own; its photo, voice note and views go too. */
export async function deleteMoment(viewer: Viewer, id: string): Promise<{ deleted: true }> {
  requireFeature("moments");
  const row = isMomentId(id) ? await getRow<MomentRow>("moments", id) : null;
  if (!row || row.userId !== viewer.id) throw notFound();
  if (row.hasPhoto) await deleteS3Private(mediaName(row.$id, "photo"));
  if (row.hasAudio) await deleteS3Private(mediaName(row.$id, "audio"));
  for (const view of await listRows<MomentViewRow>("momentViews", [Query.equal("momentId", row.$id)])) await deleteRow("momentViews", view.$id);
  await deleteRow("moments", row.$id);
  return { deleted: true };
}
