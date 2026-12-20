import assert from "node:assert/strict";
import { createRequire } from "node:module";

/**
 * An in-memory Appwrite for the community tests: no credentials, accounts or live calls. Supports the query
 * methods lib/community uses (equal, comparisons, order, limit, offset, cursorAfter; select is ignored) and
 * records Expo push sends instead of making them.
 */
export const COMMUNITY_ENV: Record<string, string> = {
  NEXT_PUBLIC_APPWRITE_COMMUNITY_SETTINGS_COLLECTION_ID: "community_settings",
  NEXT_PUBLIC_APPWRITE_MEMBER_ACTIVITIES_COLLECTION_ID: "member_activities",
  NEXT_PUBLIC_APPWRITE_OFFLINE_PASSES_COLLECTION_ID: "offline_passes",
  NEXT_PUBLIC_APPWRITE_OFFLINE_CHECKINS_COLLECTION_ID: "offline_checkins",
  NEXT_PUBLIC_APPWRITE_FOLLOWS_COLLECTION_ID: "follows",
  NEXT_PUBLIC_APPWRITE_BLOCKS_COLLECTION_ID: "blocks",
  NEXT_PUBLIC_APPWRITE_REPORTS_COLLECTION_ID: "reports",
  NEXT_PUBLIC_APPWRITE_SESSION_POSTS_COLLECTION_ID: "session_posts",
  NEXT_PUBLIC_APPWRITE_KUDOS_COLLECTION_ID: "kudos",
  NEXT_PUBLIC_APPWRITE_COMMENTS_COLLECTION_ID: "comments",
  NEXT_PUBLIC_APPWRITE_NOTIFICATIONS_COLLECTION_ID: "notifications",
  NEXT_PUBLIC_APPWRITE_PUSH_DEVICES_COLLECTION_ID: "push_devices",
  NEXT_PUBLIC_APPWRITE_CHALLENGES_COLLECTION_ID: "challenges",
  NEXT_PUBLIC_APPWRITE_MEMBER_POSTS_COLLECTION_ID: "member_posts",
  NEXT_PUBLIC_APPWRITE_MOMENTS_COLLECTION_ID: "moments",
  NEXT_PUBLIC_APPWRITE_MOMENT_VIEWS_COLLECTION_ID: "moment_views",
};

export const db = new Map<string, Map<string, Record<string, unknown>>>();
export const pushes: { to: string; title?: string; body?: string; data?: unknown }[] = [];
let sequence = 0;

export function table(name: string): Map<string, Record<string, unknown>> {
  if (!db.has(name)) db.set(name, new Map());
  return db.get(name)!;
}
export function seed(name: string, row: Record<string, unknown>): Record<string, unknown> {
  const stored = { $createdAt: new Date().toISOString(), $updatedAt: new Date().toISOString(), ...row };
  table(name).set(String(row.$id), stored);
  return stored;
}
export const rowsOf = (name: string) => [...table(name).values()];

type QueryJson = { method: string; attribute?: string; values?: unknown[] };

function matches(row: Record<string, unknown>, query: QueryJson): boolean {
  const value = row[query.attribute ?? ""];
  const target = query.values?.[0] as never;
  switch (query.method) {
    case "equal": return (query.values ?? []).some(candidate => candidate === value);
    case "notEqual": return !(query.values ?? []).some(candidate => candidate === value);
    case "greaterThan": return value !== undefined && value !== null && (value as never) > target;
    case "greaterThanEqual": return value !== undefined && value !== null && (value as never) >= target;
    case "lessThan": return value !== undefined && value !== null && (value as never) < target;
    case "lessThanEqual": return value !== undefined && value !== null && (value as never) <= target;
    case "isNull": return value === undefined || value === null;
    case "isNotNull": return value !== undefined && value !== null;
    default: return true;
  }
}

export function installAppwrite(): () => void {
  const require = createRequire(import.meta.url);
  const serverPath = require.resolve("next/server");
  require.cache[serverPath] = { id: serverPath, filename: serverPath, loaded: true, exports: { ...require("next/server"), connection: async () => undefined } } as NodeJS.Module;
  Object.assign(process.env, {
    NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "community-test",
    APPWRITE_KEY: "synthetic-key", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "community-test",
    APPWRITE_CHECKIN_SECRET: "synthetic-checkin-secret-".repeat(3),
    ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(key => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${key}`, key.toLowerCase()])),
    ...COMMUNITY_ENV,
  });
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://exp.host") {
      for (const message of JSON.parse(String(init?.body ?? "[]"))) pushes.push(message);
      return Response.json({ data: [] });
    }
    assert.equal(url.origin, "https://appwrite.test", "tests never contact a real backend");
    if (/\/users\//.test(url.pathname)) return Response.json({ $id: url.pathname.split("/").at(-1), status: true });
    const match = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname);
    assert.ok(match, `Unexpected SDK request: ${url.pathname}`);
    const [, collection, id] = match;
    const method = init?.method ?? "GET";
    const rows = table(collection);
    if (method === "GET" && id) {
      const row = rows.get(decodeURIComponent(id));
      return row ? Response.json(row) : Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
    }
    if (method === "GET") {
      const queries: QueryJson[] = [...url.searchParams.values()].map(value => JSON.parse(value));
      let documents = [...rows.values()].filter(row => queries.every(query => matches(row, query)));
      for (const order of queries.filter(query => query.method === "orderAsc" || query.method === "orderDesc").reverse()) {
        const sign = order.method === "orderAsc" ? 1 : -1;
        documents = [...documents].sort((a, b) => sign * String(a[order.attribute!] ?? "").localeCompare(String(b[order.attribute!] ?? "")));
      }
      const cursor = queries.find(query => query.method === "cursorAfter");
      if (cursor) documents = documents.slice(documents.findIndex(row => row.$id === cursor.values?.[0]) + 1);
      const offset = queries.find(query => query.method === "offset");
      if (offset) documents = documents.slice(Number(offset.values?.[0]));
      const total = documents.length;
      const limit = queries.find(query => query.method === "limit");
      if (limit) documents = documents.slice(0, Number(limit.values?.[0]));
      return Response.json({ total, documents });
    }
    if (method === "DELETE") {
      if (!rows.delete(decodeURIComponent(id))) return Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as { documentId?: string; data: Record<string, unknown>; permissions?: string[] };
    const documentId = id ? decodeURIComponent(id) : String(body.documentId);
    if (method === "POST" && rows.has(documentId)) return Response.json({ code: 409, type: "document_already_exists", message: "conflict" }, { status: 409 });
    if (method === "PATCH" && !rows.has(documentId)) return Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
    const now = new Date(Date.parse("2026-10-02T00:00:00Z") + ++sequence * 1000).toISOString();
    const row = Object.fromEntries(Object.entries({ $createdAt: now, ...rows.get(documentId), ...body.data, ...(body.permissions ? { $permissions: body.permissions } : {}), $id: documentId, $updatedAt: now }).filter(([, value]) => value !== null));
    rows.set(documentId, row);
    return Response.json(row, { status: method === "POST" ? 201 : 200 });
  };
  return () => { globalThis.fetch = original; };
}

export async function resetDb(): Promise<void> {
  db.clear();
  pushes.length = 0;
  const { invalidateSharedReads } = await import("../lib/appwrite/database");
  for (const collection of ["events", "communities", "places", "activities", "memberships", "rsvps"]) invalidateSharedReads(collection);
  const { resetRateLimits } = await import("../lib/community/api");
  resetRateLimits();
}

export function member(id: string, overrides: Record<string, unknown> = {}) {
  return seed("profiles", {
    $id: id, userId: id, username: id, displayName: id[0].toUpperCase() + id.slice(1), fitnessId: `NF-${id.toUpperCase().padEnd(16, "0").slice(0, 16).replace(/[^A-F0-9]/g, "A")}`,
    city: "Noida", visibility: "public", showActivity: true, showCommunities: true, notifications: true, memberSince: "2026-01-01T00:00:00.000Z", ...overrides,
  });
}

export const viewer = (id: string, labels: string[] = []) => ({ id, labels });

/** A published event at the stadium (28.5700, 77.3200), with its club and venue. */
export function seedEvent(id: string, start: number, end: number, overrides: Record<string, unknown> = {}, payload: Record<string, unknown> = {}) {
  if (!table("communities").has("club-dawn")) {
    seed("communities", { $id: "club-dawn", slug: "dawn-runners", status: "published", organizerUserId: "organizer", payload: JSON.stringify({ slug: "dawn-runners", name: "Dawn Runners", category: "running", organizerUserIds: ["organizer"] }) });
    seed("places", { $id: "place-stadium", slug: "stadium", status: "published", payload: JSON.stringify({ slug: "stadium", name: "Noida Stadium", sector: "Sector 21A", coordinates: { lat: 28.57, lng: 77.32 } }) });
  }
  return seed("events", {
    $id: id, slug: `${id}-slug`, title: `Session ${id}`, status: "published", demo: false, capacity: 20, organizerUserId: "organizer",
    activityId: "running", communitySlug: "dawn-runners", venueSlug: "stadium", sector: "Sector 21A",
    date: new Date(start + 330 * 60_000).toISOString().slice(0, 10), startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
    payload: JSON.stringify({ price: "FREE", communityName: "Dawn Runners", venueName: "Noida Stadium", startTime: "06:00 AM", endTime: "07:00 AM", category: "running", description: "A run.", ...payload }),
    ...overrides,
  });
}

export async function rsvp(eventId: string, userId: string, seatNumber = 1, fields: Record<string, unknown> = {}) {
  const { rsvpDocumentId } = await import("../lib/services/participation");
  return seed("rsvps", { $id: rsvpDocumentId(eventId, userId), eventId, userId, status: "confirmed", seatNumber, createdAt: new Date().toISOString(), ...fields });
}

export async function checkIn(eventId: string, userId: string, at: string) {
  const { checkInDocumentId } = await import("../lib/services/participation");
  return seed("checkins", { $id: checkInDocumentId(eventId, userId), eventId, userId, timestamp: at, verificationMethod: "organizer_qr" });
}

export const rejectsWith = (promise: Promise<unknown>, code: string) => assert.rejects(promise, (error: { code?: string }) => {
  assert.equal(error.code, code);
  return true;
});
