import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { installAppwrite, member, resetDb, rejectsWith, rowsOf, viewer } from "./community-harness";

let moments: typeof import("../lib/community/moments");
let social: typeof import("../lib/community/social");
let settings: typeof import("../lib/community/settings");
let s3: typeof import("../lib/media-s3");
let restore: () => void;
const objects = new Map<string, Uint8Array>();

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
const M4A = new Uint8Array([0, 0, 0, 0x1c, ...[..."ftypM4A "].map(char => char.charCodeAt(0)), 0, 0, 0, 0]);
const HERE = { lat: 28.5355, lng: 77.391, accuracyM: 12 };

before(async () => {
  restore = installAppwrite();
  moments = await import("../lib/community/moments");
  social = await import("../lib/community/social");
  settings = await import("../lib/community/settings");
  s3 = await import("../lib/media-s3");
  s3.setS3ClientForTests({ async send(command) {
    const input = command.input as { Key: string; Body?: Uint8Array };
    if (command.constructor.name === "DeleteObjectCommand") { objects.delete(input.Key); return {}; }
    if (input.Body) { objects.set(input.Key, input.Body); return {}; }
    const found = objects.get(input.Key);
    if (!found) throw Object.assign(new Error("absent"), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => found } };
  } });
  process.env.MEDIA_S3_BUCKET = "noida-media";
});
after(() => { restore(); s3.setS3ClientForTests(null); delete process.env.MEDIA_S3_BUCKET; });
beforeEach(async () => {
  await resetDb();
  objects.clear();
  member("asha");
  member("ravi");
  member("priya", { visibility: "private" });
});

const befriend = async (follower: string, followee: string) => { await social.follow(viewer(follower), followee); await social.acceptFollowRequest(viewer(followee), follower); };
const stage = (owner: string, id: string, bytes: Uint8Array) => { objects.set(`uploads/${owner}/${id}`, bytes); return id; };

test("moments: approved followers see them for a week, grouped and unseen first; strangers and requesters never do", async () => {
  member("asha", { visibility: "private" });
  await befriend("ravi", "asha");
  await social.follow(viewer("priya"), "asha");
  const { moment, created } = await moments.createMoment(viewer("asha"), { clientId: "m-0001", text: "Sunrise at the lake", ...HERE });
  assert.equal(created, true);
  assert.equal(moment.mine, true);
  assert.equal((await moments.createMoment(viewer("asha"), { clientId: "m-0001", text: "Sunrise at the lake", ...HERE })).created, false, "idempotent");
  const feed = await moments.momentsFeed(viewer("ravi"));
  assert.deepEqual(feed.people.map(group => [group.person.username, group.moments.length, group.allSeen]), [["asha", 1, false]]);
  assert.deepEqual(feed.people[0].moments[0].at, { lat: HERE.lat, lng: HERE.lng });
  assert.equal((await moments.momentsFeed(viewer("priya"))).people.length, 0, "a pending request sees nothing");
  await moments.viewMoment(viewer("ravi"), moment.id);
  assert.equal((await moments.momentsFeed(viewer("ravi"))).people[0].allSeen, true);
  assert.deepEqual((await moments.momentViewers(viewer("asha"), moment.id)).viewers.map(person => person.username), ["ravi"]);
  await rejectsWith(moments.momentViewers(viewer("ravi"), moment.id), "FORBIDDEN");
  assert.equal((await moments.momentsFeed(viewer("asha"))).mine[0].viewsCount, 1);
  await rejectsWith(moments.viewMoment(viewer("priya"), moment.id), "NOT_FOUND");
  // A week later it's gone for followers, kept in the author's archive.
  assert.equal((await moments.momentsFeed(viewer("ravi"), Date.now() + 6 * 86_400_000)).people.length, 1, "still there after 6 days");
  assert.equal((await moments.momentsFeed(viewer("ravi"), Date.now() + 7 * 86_400_000 + 60_000)).people.length, 0);
  assert.equal((await moments.momentArchive(viewer("asha"), null, 20)).items.length, 1);
});

test("moments: only-me stays private; a spot in a privacy zone is hidden; blocks hide everything", async () => {
  await befriend("ravi", "asha");
  await moments.createMoment(viewer("asha"), { clientId: "m-0002", text: "Just mine", audience: "only_me", ...HERE });
  assert.equal((await moments.momentsFeed(viewer("ravi"))).people.length, 0);
  await settings.writeSettings("asha", current => ({ ...current, privacyZones: [{ id: "z1", lat: HERE.lat, lng: HERE.lng, radiusM: 200 }] }));
  await moments.createMoment(viewer("asha"), { clientId: "m-0003", text: "Home run", placeSlug: "nowhere", ...HERE });
  const seen = (await moments.momentsFeed(viewer("ravi"))).people[0].moments[0];
  assert.equal(seen.at, null, "the spot is left out inside a privacy zone");
  assert.notEqual((await moments.momentsFeed(viewer("asha"))).mine[0].at, null, "the author always sees it");
  await social.block(viewer("asha"), "ravi");
  assert.equal((await moments.momentsFeed(viewer("ravi"))).people.length, 0);
});

test("moments: photo and voice note are private objects served only to people who may see them, and deleted with it", async () => {
  member("asha", { visibility: "private" });
  await befriend("ravi", "asha");
  const { moment } = await moments.createMoment(viewer("asha"), {
    clientId: "m-0004", photoUpload: stage("asha", "a".repeat(24), JPEG), audioUpload: stage("asha", "b".repeat(24), M4A), audioMs: 4000, ...HERE,
  });
  assert.equal(moment.photo, `/api/app/moments/${moment.id}/photo`);
  assert.equal((await moments.momentMedia(viewer("ravi"), moment.id, "photo")).type, "image/jpeg");
  assert.equal((await moments.momentMedia(viewer("ravi"), moment.id, "audio")).type, "audio/mp4");
  await rejectsWith(moments.momentMedia(viewer("priya"), moment.id, "photo"), "NOT_FOUND");
  await rejectsWith(moments.createMoment(viewer("asha"), { clientId: "m-0005", photoUpload: stage("asha", "c".repeat(24), M4A), ...HERE }), "MEDIA_TYPE_UNSUPPORTED");
  await rejectsWith(moments.createMoment(viewer("ravi"), { clientId: "m-0006", photoUpload: "a".repeat(24), ...HERE }), "UPLOAD_MISSING");
  await rejectsWith(moments.deleteMoment(viewer("ravi"), moment.id), "NOT_FOUND");
  assert.deepEqual(await moments.deleteMoment(viewer("asha"), moment.id), { deleted: true });
  assert.equal([...objects.keys()].filter(key => key.startsWith("private/")).length, 0);
  assert.equal(rowsOf("moments").length, 0);
});

test("moments: a rough GPS fix, an empty moment and a future time are refused", async () => {
  await rejectsWith(moments.createMoment(viewer("asha"), { clientId: "m-0007", text: "Hi", ...HERE, accuracyM: 400 }), "VALIDATION");
  await rejectsWith(moments.createMoment(viewer("asha"), { clientId: "m-0008", ...HERE }), "VALIDATION");
  const { moment } = await moments.createMoment(viewer("asha"), { clientId: "m-0009", text: "Later", ...HERE, createdAt: new Date(Date.now() + 86_400_000).toISOString() });
  assert.ok(Date.parse(moment.createdAt) <= Date.now(), "never in the future");
});

test("profiles: a request shows on the requester's side as requestedYou", async () => {
  await social.follow(viewer("ravi"), "asha");
  assert.equal((await social.profileSocial("asha", "ravi"))?.requestedYou, true);
  assert.equal((await social.profileSocial("ravi", "asha"))?.requestedYou, false);
});

const BBOX = "77.3,28.5,77.5,28.6";

test("moments: a public profile's moments are on the map for every member nearby; private ones only for followers", async () => {
  // asha is public, priya private. ravi follows neither.
  const { moment } = await moments.createMoment(viewer("asha"), { clientId: "m-0101", text: "Open run", ...HERE });
  await moments.createMoment(viewer("priya"), { clientId: "m-0102", text: "Just friends", ...HERE });
  const nearby = await moments.nearbyMoments(viewer("ravi"), BBOX);
  assert.deepEqual(nearby.people.map(group => group.person.username), ["asha"]);
  assert.equal((await moments.momentMedia(viewer("ravi"), moment.id, "photo").catch(error => error.code)), "NOT_FOUND", "no photo on this one");
  assert.deepEqual(await moments.viewMoment(viewer("ravi"), moment.id), { seen: true }, "anyone may open a public moment");
  assert.equal((await moments.momentsFeed(viewer("ravi"))).people.length, 0, "the stories row is still only people you follow");
  assert.equal((await moments.nearbyMoments(viewer("ravi"), "70,20,71,21")).people.length, 0, "somewhere else on the map");
  await rejectsWith(moments.nearbyMoments(viewer("ravi"), "70,20,80,30"), "VALIDATION");
  // A spot inside a privacy zone never goes on the map.
  await settings.writeSettings("asha", current => ({ ...current, privacyZones: [{ id: "z1", lat: HERE.lat, lng: HERE.lng, radiusM: 200 }] }));
  assert.equal((await moments.nearbyMoments(viewer("ravi"), BBOX)).people.length, 0);
  // Minors and adults never see each other's.
  await settings.writeSettings("asha", current => ({ ...current, privacyZones: [] }));
  await settings.writeSettings("ravi", current => ({ ...current, minor: true }));
  assert.equal((await moments.nearbyMoments(viewer("ravi"), BBOX)).people.length, 0);
});
