import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { encodePolyline } from "../lib/community/geo";
import { eventRouteSchema, routeLength } from "../lib/content-schema";
import { checkIn, installAppwrite, member, rejectsWith, resetDb, seedEvent, viewer } from "./community-harness";

let map: typeof import("../lib/community/map");
let posts: typeof import("../lib/community/session-posts");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  map = await import("../lib/community/map");
  posts = await import("../lib/community/session-posts");
});
after(() => restore());
beforeEach(() => resetDb());

const ROUTE = encodePolyline([{ lat: 28.57, lng: 77.32 }, { lat: 28.58, lng: 77.32 }, { lat: 28.58, lng: 77.33 }]);

test("an event route must be a drawable polyline; its length is measured on the server", () => {
  assert.equal(eventRouteSchema.safeParse({ polyline: ROUTE, distanceM: 1 }).success, true);
  assert.equal(eventRouteSchema.safeParse({ polyline: "@@", distanceM: 1 }).success, false);
  assert.equal(eventRouteSchema.safeParse({ polyline: ROUTE, distanceM: -1 }).success, false);
  const length = routeLength(ROUTE);
  assert.ok(length > 2000 && length < 2300, `about 1.1 km + 1 km, got ${length}`);
});

test("the organizer's route is the session post's routePreview", async () => {
  member("asha");
  const start = Date.now() - 5 * 3_600_000;
  seedEvent("ev1", start, start + 3_600_000, {}, { route: { polyline: ROUTE, distanceM: 2100 } });
  await checkIn("ev1", "asha", new Date(start).toISOString());
  const post = await posts.getEventSessionPost(viewer("asha"), "ev1-slug");
  assert.equal(post?.routePreview, ROUTE);
});

test("GET /api/app/map is off by default, then answers by bounding box and time", async () => {
  await rejectsWith(map.mapView(new URLSearchParams({ bounds: "28,77,29,78" })), "FEATURE_OFF");
  process.env.COMMUNITY_MAP_ENABLED = "true";
  try {
    const soon = Date.now() + 86_400_000;
    seedEvent("near", soon, soon + 3_600_000);
    seedEvent("later", soon + 60 * 86_400_000, soon + 60 * 86_400_000 + 3_600_000);
    const view = await map.mapView(new URLSearchParams({ bounds: "28.5,77.2,28.7,77.4" }));
    assert.deepEqual(view.places.map(place => place.slug), ["stadium"]);
    assert.deepEqual(view.events.map(event => event.id), ["near"], "30 days by default");
    const elsewhere = await map.mapView(new URLSearchParams({ bounds: "12,77,13,78" }));
    assert.deepEqual([elsewhere.places.length, elsewhere.events.length], [0, 0]);
    await rejectsWith(map.mapView(new URLSearchParams({ bounds: "28,77,35,78" })), "VALIDATION");
    await rejectsWith(map.mapView(new URLSearchParams({ bounds: "nope" })), "VALIDATION");
  } finally {
    delete process.env.COMMUNITY_MAP_ENABLED;
  }
});
