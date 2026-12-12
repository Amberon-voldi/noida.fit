import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { checkIn, installAppwrite, member, resetDb, rsvp, seedEvent, viewer } from "./community-harness";

let activities: typeof import("../lib/community/activities");
let geo: typeof import("../lib/community/geo");
let presence: typeof import("../lib/community/presence");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  activities = await import("../lib/community/activities");
  geo = await import("../lib/community/geo");
  presence = await import("../lib/community/presence");
});
after(() => restore());

const START = Date.now() - 4 * 3_600_000;
const END = START + 3_600_000;
const VENUE = { lat: 28.57, lng: 77.32 };

beforeEach(async () => {
  await resetDb();
  member("asha");
  seedEvent("ev1", START, END);
  await rsvp("ev1", "asha");
});

/** Points every 30 s from `from` for `minutes`, wandering within ~20 m of `at`. */
function stay(at: { lat: number; lng: number }, from: number, minutes: number) {
  return Array.from({ length: minutes * 2 }, (_, i) => ({ lat: at.lat + (i % 3) * 0.00005, lng: at.lng + (i % 2) * 0.00005, t: from + i * 30_000, alt: null as number | null }));
}

function upload(points: { lat: number; lng: number; t: number; alt: number | null }[], overrides: Record<string, unknown> = {}) {
  const startedAt = points[0]?.t ?? START, endedAt = (points.at(-1)?.t ?? START) + 1000;
  return activities.uploadActivity(viewer("asha"), {
    clientId: `client-${Math.random().toString(36).slice(2, 12)}`, sport: "run", title: "Run",
    startedAt: new Date(startedAt).toISOString(), endedAt: new Date(endedAt).toISOString(),
    movingMs: 0, distanceM: 0, elevationGainM: 0, route: points.length ? geo.encodeRoute(points, startedAt) : null, eventId: "ev1", ...overrides,
  });
}

test("supported: 10+ minutes at the venue inside the session's window", async () => {
  const { activity } = await upload(stay(VENUE, START, 40));
  assert.equal(activity.link?.presence, "supported");
});

test("not matched: a route somewhere else; ineligible: mocked location or too few points; no_route without one", async () => {
  assert.equal((await upload(stay({ lat: 28.6, lng: 77.4 }, START, 40))).activity.link?.presence, "not_matched");
  assert.equal((await upload(stay(VENUE, START, 40), { flags: { mockedLocation: true } })).activity.link?.presence, "ineligible");
  assert.equal((await upload(stay(VENUE, START, 5))).activity.link?.presence, "ineligible");
  assert.equal((await upload([], { startedAt: new Date(START).toISOString(), endedAt: new Date(END).toISOString() })).activity.link?.presence, "no_route");
});

test("route sessions: a run that starts at the venue, leaves and comes back is supported", () => {
  const out = Array.from({ length: 60 }, (_, i) => ({ lat: VENUE.lat + Math.min(i, 60 - i) * 0.0003, lng: VENUE.lng, t: START + i * 60_000, alt: null }));
  const points = out.map(point => ({ ...point }));
  const result = presence.computePresence({ sport: "run", linked: true, mocked: false, points, stats: { tooFast: 0, steps: 59 }, activity: { startedAt: START, endedAt: START + 59 * 60_000 } },
    { startsAt: new Date(START).toISOString(), endsAt: new Date(END).toISOString(), centre: VENUE });
  assert.equal(result, "supported");
  const walk = presence.computePresence({ sport: "walk", linked: true, mocked: false, points, stats: { tooFast: 0, steps: 59 }, activity: { startedAt: START, endedAt: START + 59 * 60_000 } },
    { startsAt: new Date(START).toISOString(), endsAt: new Date(END).toISOString(), centre: VENUE });
  assert.equal(walk, "not_matched", "P3 is for runs and rides");
});

test("P1: the activity must overlap half the session; too many dropped fixes are ineligible", () => {
  const points = stay(VENUE, END + 10 * 60_000, 20);
  const event = { startsAt: new Date(START).toISOString(), endsAt: new Date(END).toISOString(), centre: VENUE };
  assert.equal(presence.computePresence({ sport: "run", linked: true, mocked: false, points, stats: { tooFast: 0, steps: 39 }, activity: { startedAt: points[0].t, endedAt: points.at(-1)!.t } }, event), "not_matched");
  const good = stay(VENUE, START, 40);
  assert.equal(presence.computePresence({ sport: "run", linked: true, mocked: false, points: good, stats: { tooFast: 5, steps: 79 }, activity: { startedAt: START, endedAt: good.at(-1)!.t } }, event), "ineligible");
});

test("the event's meeting point is the centre when set, and the venue's geofence bounds it", async () => {
  seedEvent("ev1", START, END, {}, { meetingPoint: { lat: 28.58, lng: 77.32 } });
  const { invalidateSharedReads } = await import("../lib/appwrite/database");
  invalidateSharedReads("events");
  assert.equal((await upload(stay(VENUE, START, 40))).activity.link?.presence, "not_matched");
  assert.equal((await upload(stay({ lat: 28.58, lng: 77.32 }, START, 40))).activity.link?.presence, "supported");
  assert.equal(presence.geofenceRadius(900), 500);
  assert.equal(presence.geofenceRadius(undefined), 150);
});

test("the organizer's guest list hints at members with supported presence who weren't checked in; it never checks them in", async () => {
  member("ravi");
  await rsvp("ev1", "ravi", 2);
  await upload(stay(VENUE, START, 40));
  await checkIn("ev1", "ravi", new Date(START + 60_000).toISOString());
  const data = await import("../lib/data");
  const organizer = await import("../lib/services/organizer");
  const event = { ...(await data.getEventAnyStatus("ev1"))!, organizerUserIds: ["organizer"] };
  const summary = await organizer.getOrganizerEventSummary({ id: "organizer", labels: [] }, event);
  const asha = summary.attendees.find(attendee => attendee.displayName === "Asha");
  assert.equal(asha?.presence, "supported");
  assert.equal(asha?.checkInStatus, "not_checked_in");
  assert.equal(summary.checkedIn, 1);
});
