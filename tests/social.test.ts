import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createRequire } from "node:module";

// Isolated Appwrite transport: no network. Users carry prefs; rsvps, checkins and memberships live in memory.
const originalFetch = globalThis.fetch;
let rows: Map<string, Record<string, unknown>[]>;
let users: Map<string, { $id: string; name: string; prefs: Record<string, unknown> }>;
let going: typeof import("../lib/services/going");

before(async () => {
  const require = createRequire(import.meta.url);
  const serverPath = require.resolve("next/server");
  require.cache[serverPath] = { id: serverPath, filename: serverPath, loaded: true, exports: { ...require("next/server"), connection: async () => undefined } } as NodeJS.Module;
  Object.assign(process.env, {
    NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "social-test", APPWRITE_KEY: "synthetic-key", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "social-test",
    ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(key => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${key}`, key.toLowerCase()])),
  });
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://appwrite.test");
    const user = /\/users\/([^/]+)$/.exec(url.pathname);
    if (user) { const found = users.get(decodeURIComponent(user[1])); return found ? Response.json({ ...found, status: true }) : Response.json({ code: 404, type: "user_not_found" }, { status: 404 }); }
    const match = /collections\/([^/]+)\/documents$/.exec(url.pathname);
    assert.ok(match, url.pathname);
    const queries = [...url.searchParams.values()].map(value => JSON.parse(value));
    const documents = (rows.get(match[1]) ?? []).filter(row => queries.filter(query => query.method === "equal").every(query => query.values.includes(row[query.attribute])));
    return Response.json({ total: documents.length, documents });
  };
  going = await import("../lib/services/going");
});
after(() => { globalThis.fetch = originalFetch; });

const iso = (offsetMinutes: number) => new Date(Date.now() + offsetMinutes * 60_000).toISOString();

test("names are shown as first name and last initial, and odd names aren't shown", () => {
  assert.equal(going.shortName("asha kumar"), "Asha K.");
  assert.equal(going.shortName("Ravi"), "Ravi");
  assert.equal(going.shortName("  Neha   R  Sharma "), "Neha S.");
  assert.equal(going.shortName("A"), null);
  assert.equal(going.shortName("123 @@@"), null);
});

test("who's going counts everyone, names only members who opted in, and reports urgency", async () => {
  rows = new Map([
    ["rsvps", [
      { eventId: "ev", userId: "u1", status: "confirmed", createdAt: iso(-5) },
      { eventId: "ev", userId: "u2", status: "confirmed", createdAt: iso(-60 * 24 * 3) },
      { eventId: "ev", userId: "u3", status: "confirmed", createdAt: iso(-10) },
      { eventId: "ev", userId: "guest.abc", status: "confirmed", createdAt: iso(-20) },
      { eventId: "ev", userId: "u4", status: "pending", createdAt: iso(-2), amount: 9900 },
      { eventId: "ev", userId: "u5", status: "pending", createdAt: iso(-120), amount: 9900 },
    ]],
    ["checkins", [{ eventId: "ev", userId: "u1" }]],
    ["communities", [{ $id: "club1", slug: "club", status: "published", payload: JSON.stringify({ slug: "club", name: "Club" }) }]],
    ["memberships", [{ communityId: "club1", userId: "u1", status: "active" }, { communityId: "club1", userId: "u2", status: "left" }]],
  ]);
  users = new Map([
    ["u1", { $id: "u1", name: "Asha Kumar", prefs: { showGoing: true } }],
    ["u2", { $id: "u2", name: "Ravi Shah", prefs: {} }],
    ["u3", { $id: "u3", name: "Neha Singh", prefs: { showGoing: true } }],
  ]);
  const snapshot = await going.getGoingSnapshot({ id: "ev", communitySlug: "club", capacity: 6 });
  assert.equal(snapshot.going, 4, "guests count too");
  assert.equal(snapshot.spotsLeft, 1, "6 − 4 confirmed − 1 live hold (the lapsed one frees its seat)");
  assert.equal(snapshot.checkedIn, 1);
  assert.equal(snapshot.fromClub, 1, "only active followers");
  assert.deepEqual(snapshot.faces.map(face => face.name), ["Asha K.", "Neha S."], "opted-in members only, newest first");
  assert.ok(!JSON.stringify(snapshot).includes("Ravi"), "someone who didn't opt in is never named");
  assert.ok(snapshot.bookedToday >= 2 && snapshot.bookedToday <= 3);
});

test("calendar files carry reminders and the ticket link; Google links carry the session", async () => {
  const { createIcs, googleCalendarUrl } = await import("../lib/calendar");
  const input = { eventId: "e1", eventSlug: "sundowner-rave-2026-12-06", title: "Sundowner Rave", date: "2026-12-06", startTime: "04:00 PM", endTime: "08:00 PM", venueName: "Sheeshum", communityName: "Aawaara Miles" };
  const ics = createIcs(input, new Date("2026-11-30T00:00:00Z"));
  assert.match(ics, /TRIGGER:-P1D/);
  assert.match(ics, /TRIGGER:-PT2H/);
  assert.match(ics, /URL:https:\/\/noida\.fit\/event\/sundowner-rave-2026-12-06/);
  const google = new URL(googleCalendarUrl(input));
  assert.equal(google.searchParams.get("text"), "Sundowner Rave");
  assert.equal(google.searchParams.get("dates"), "20261206T103000Z/20261206T143000Z");
});

test("each event gets the flourish that fits it", async () => {
  const { burstThemeFor } = await import("../components/participation/LaserBurst");
  assert.equal(burstThemeFor({ tags: ["laser-tag"], title: "RALLYVERSE" }), "laser");
  assert.equal(burstThemeFor({ title: "Sundowner Rave" }), "sunset");
  assert.equal(burstThemeFor({ title: "Friday Night Rave" }), "rave");
  assert.equal(burstThemeFor({ title: "Saturday Sunrise Run", category: "running" }), "run");
  assert.equal(burstThemeFor({ tags: ["theme-rave"], title: "Morning run", category: "running" }), "rave");
  assert.equal(burstThemeFor({ title: "Yoga in the park", category: "wellness" }), null);
});
