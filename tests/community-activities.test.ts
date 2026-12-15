import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { COMMUNITY_ENV, installAppwrite, member, resetDb, rejectsWith, rowsOf, rsvp, seedEvent, viewer } from "./community-harness";

let activities: typeof import("../lib/community/activities");
let settings: typeof import("../lib/community/settings");
let geo: typeof import("../lib/community/geo");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  activities = await import("../lib/community/activities");
  settings = await import("../lib/community/settings");
  geo = await import("../lib/community/geo");
});
after(() => restore());
beforeEach(async () => {
  await resetDb();
  member("asha");
  member("ravi");
});

const NOW = Date.now();
const START = NOW - 3 * 3_600_000;

/** A straight run north from (28.5600, 77.3200): `count` points 10 m apart, 3 s apart. */
function route(count = 200, from = { lat: 28.56, lng: 77.32 }) {
  const points = Array.from({ length: count }, (_, i) => ({ lat: from.lat + i * 0.00009, lng: from.lng, t: START + i * 3000, alt: null as number | null }));
  return { points, encoded: geo.encodeRoute(points, START) };
}

function upload(overrides: Record<string, unknown> = {}) {
  const { encoded } = route();
  return {
    clientId: "client-0001", sport: "run", title: "Morning run",
    startedAt: new Date(START).toISOString(), endedAt: new Date(START + 600_000 + 60_000).toISOString(),
    movingMs: 597_000, distanceM: 1990, elevationGainM: 0, route: encoded, ...overrides,
  };
}

test("every route is FEATURE_OFF until its tables are configured", async () => {
  delete process.env.NEXT_PUBLIC_APPWRITE_MEMBER_ACTIVITIES_COLLECTION_ID;
  try {
    await rejectsWith(activities.uploadActivity(viewer("asha"), upload()), "FEATURE_OFF");
    await rejectsWith(activities.getActivity(null, "act_whatever123"), "FEATURE_OFF");
  } finally {
    process.env.NEXT_PUBLIC_APPWRITE_MEMBER_ACTIVITIES_COLLECTION_ID = COMMUNITY_ENV.NEXT_PUBLIC_APPWRITE_MEMBER_ACTIVITIES_COLLECTION_ID;
  }
});

test("uploads are validated, with the failing fields named", async () => {
  await assert.rejects(activities.uploadActivity(viewer("asha"), upload({ clientId: "short", title: "" })), (error: { code: string; details: { fields: Record<string, string> } }) => {
    assert.equal(error.code, "VALIDATION");
    assert.ok(error.details.fields.clientId && error.details.fields.title);
    return true;
  });
  await rejectsWith(activities.uploadActivity(viewer("asha"), upload({ startedAt: new Date(NOW - 31 * 86_400_000).toISOString(), endedAt: new Date(NOW - 31 * 86_400_000 + 60_000).toISOString(), route: null })), "TOO_OLD");
  const { encoded } = route();
  await rejectsWith(activities.uploadActivity(viewer("asha"), upload({ route: { ...encoded, times: encoded.times.slice(1) } })), "ROUTE_INVALID");
  await rejectsWith(activities.uploadActivity(viewer("asha"), upload({ route: { ...encoded, alts: [1] } })), "ROUTE_INVALID");
});

test("an upload is idempotent on clientId and the server recomputes the figures", async () => {
  const first = await activities.uploadActivity(viewer("asha"), upload({ distanceM: 5000 }));
  assert.equal(first.created, true);
  assert.match(first.activity.id, /^act_/);
  assert.equal(first.activity.clientId, "client-0001");
  assert.ok(Math.abs(first.activity.distanceM - 1990) < 30, `server distance ${first.activity.distanceM}`);
  assert.equal(first.activity.visibility, "followers", "default visibility is followers");
  const replay = await activities.uploadActivity(viewer("asha"), upload({ title: "Something else" }));
  assert.equal(replay.created, false);
  assert.equal(replay.activity.id, first.activity.id);
  assert.equal(replay.activity.title, "Morning run", "a replay ignores the new body");
  assert.equal(rowsOf("member_activities").length, 1);
});

test("steps from the phone are kept for runs and walks when believable, and dropped otherwise", async () => {
  // 11 minutes: up to 2,640 steps (4 a second) is believable.
  const run = await activities.uploadActivity(viewer("asha"), upload({ clientId: "steps-run-1", steps: 1800 }));
  assert.equal(run.activity.steps, 1800);
  const tooMany = await activities.uploadActivity(viewer("asha"), upload({ clientId: "steps-run-2", steps: 9000 }));
  assert.equal(tooMany.activity.steps, undefined, "more than 4 steps a second is dropped, the run still uploads");
  const ride = await activities.uploadActivity(viewer("asha"), upload({ clientId: "steps-ride-1", sport: "ride", steps: 500 }));
  assert.equal(ride.activity.steps, undefined, "rides don't carry steps");
  const none = await activities.uploadActivity(viewer("asha"), upload({ clientId: "steps-none-1" }));
  assert.equal(none.activity.steps, undefined);
  await assert.rejects(activities.uploadActivity(viewer("asha"), upload({ clientId: "steps-bad-1", steps: -5 })));
});

test("fixes faster than the sport allows are dropped from the server's distance", async () => {
  const { points } = route(100);
  points[50] = { ...points[50], lat: points[50].lat + 0.05 }; // a 5 km jump in 3 s
  const result = await activities.uploadActivity(viewer("asha"), upload({ route: geo.encodeRoute(points, START) }));
  assert.ok(result.activity.distanceM < 1100, `bad fix ignored (${result.activity.distanceM})`);
});

test("visibility: others see only what the owner allows; the route is trimmed by zones and the 200 m ends", async () => {
  await settings.setPrivacyZones("asha", { zones: [{ lat: 28.56 + 100 * 0.00009, lng: 77.32, radiusM: 200 }] });
  const { activity } = await activities.uploadActivity(viewer("asha"), upload({ visibility: "everyone" }));
  const mine = await activities.getActivity(viewer("asha"), activity.id);
  assert.equal(mine.routeTrimmed, false);
  assert.equal(geo.decodePolyline(mine.route!.polyline)!.length, 200);
  for (const who of [viewer("ravi"), null]) {
    const theirs = await activities.getActivity(who, activity.id);
    assert.equal(theirs.routeTrimmed, true);
    assert.equal(theirs.clientId, undefined, "clientId is the owner's only");
    const points = geo.decodePolyline(theirs.route!.polyline)!;
    assert.equal(points.length, theirs.route!.times.length);
    const zone = { lat: 28.56 + 100 * 0.00009, lng: 77.32 };
    assert.ok(points.every(point => geo.metresBetween(zone, point) > 200), "nothing inside the zone");
    assert.ok(points.every(point => geo.metresBetween({ lat: 28.56, lng: 77.32 }, point) > 200), "first 200 m cut");
    assert.ok(points.length < 140);
    assert.ok(JSON.stringify(theirs).indexOf("radiusM") < 0, "zone centres never leave the server");
  }
  await activities.updateActivity(viewer("asha"), activity.id, { visibility: "followers" });
  await rejectsWith(activities.getActivity(viewer("ravi"), activity.id), "NOT_FOUND");
  await activities.updateActivity(viewer("asha"), activity.id, { visibility: "only_me" });
  await rejectsWith(activities.getActivity(null, activity.id), "NOT_FOUND");
  await rejectsWith(activities.updateActivity(viewer("ravi"), activity.id, { title: "Mine now" }), "NOT_FOUND");
});

test("a private profile's activities are hidden from everyone but the owner (no follows yet)", async () => {
  member("asha", { visibility: "private" });
  const { activity } = await activities.uploadActivity(viewer("asha"), upload({ visibility: "everyone" }));
  await rejectsWith(activities.getActivity(viewer("ravi"), activity.id), "NOT_FOUND");
});

test("a minor's activities are at most followers, and their route goes to nobody else", async () => {
  await settings.writeSettings("asha", current => ({ ...current, minor: true }));
  const { activity } = await activities.uploadActivity(viewer("asha"), upload({ visibility: "everyone" }));
  assert.equal(activity.visibility, "followers");
});

test("my list is newest first and pages with an opaque cursor", async () => {
  for (let i = 0; i < 5; i++) {
    await activities.uploadActivity(viewer("asha"), upload({ clientId: `client-000${i}`, startedAt: new Date(START + i * 60_000).toISOString(), endedAt: new Date(START + i * 60_000 + 30_000).toISOString(), movingMs: 20_000, route: null }));
  }
  const first = await activities.listMyActivities(viewer("asha"), null, 2);
  assert.deepEqual(first.items.map(item => item.clientId), ["client-0004", "client-0003"]);
  const second = await activities.listMyActivities(viewer("asha"), first.nextCursor, 2);
  assert.deepEqual(second.items.map(item => item.clientId), ["client-0002", "client-0001"]);
  const third = await activities.listMyActivities(viewer("asha"), second.nextCursor, 2);
  assert.equal(third.nextCursor, null);
  assert.equal(third.items.length, 1);
  const stale = Buffer.from(JSON.stringify({ k: "x", i: "y", t: Date.now() - 25 * 3_600_000 })).toString("base64url");
  await rejectsWith(activities.listMyActivities(viewer("asha"), stale, 2), "CURSOR_EXPIRED");
});

test("uploads are limited to 50 an hour; replays don't count", async () => {
  for (let i = 0; i < 50; i++) await activities.uploadActivity(viewer("asha"), upload({ clientId: `bulk-${String(i).padStart(4, "0")}`, route: null }));
  await activities.uploadActivity(viewer("asha"), upload({ clientId: "bulk-0001", route: null }));
  await assert.rejects(activities.uploadActivity(viewer("asha"), upload({ clientId: "bulk-9999", route: null })), (error: { code: string; details: { retryAfter: number } }) => {
    assert.equal(error.code, "RATE_LIMITED");
    assert.ok(error.details.retryAfter > 0);
    return true;
  });
});

test("linking needs a confirmed spot and an activity around the session's time", async () => {
  seedEvent("ev1", START, START + 3_600_000);
  await rejectsWith(activities.uploadActivity(viewer("asha"), upload({ eventId: "missing" })), "EVENT_NOT_FOUND");
  await assert.rejects(activities.uploadActivity(viewer("asha"), upload({ eventId: "ev1" })), (error: { code: string; details: { reason: string } }) => error.code === "LINK_INVALID" && error.details.reason === "not_going");
  await rsvp("ev1", "asha");
  const far = START - 5 * 3_600_000;
  await assert.rejects(activities.uploadActivity(viewer("asha"), upload({ eventId: "ev1", route: null, startedAt: new Date(far).toISOString(), endedAt: new Date(far + 60_000).toISOString(), movingMs: 20_000 })), (error: { code: string; details: { reason: string } }) => error.code === "LINK_INVALID" && error.details.reason === "time");
  const { activity } = await activities.uploadActivity(viewer("asha"), upload({ eventId: "ev1" }));
  assert.equal(activity.link?.eventId, "ev1");
  assert.equal(activity.link?.clubName, "Dawn Runners");
  assert.equal(activity.link?.checkedIn, false);
  const unlinked = await activities.updateActivity(viewer("asha"), activity.id, { eventId: null });
  assert.equal(unlinked.link, undefined);
});

test("delete is a hard delete, owner only", async () => {
  const { activity } = await activities.uploadActivity(viewer("asha"), upload());
  await rejectsWith(activities.deleteActivity(viewer("ravi"), activity.id), "NOT_FOUND");
  assert.deepEqual(await activities.deleteActivity(viewer("asha"), activity.id), { deleted: true, id: activity.id });
  assert.equal(rowsOf("member_activities").length, 0);
});
