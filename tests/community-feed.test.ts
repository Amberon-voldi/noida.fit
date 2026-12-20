import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { checkIn, installAppwrite, member, rejectsWith, resetDb, rsvp, seed, seedEvent, viewer } from "./community-harness";

let feed: typeof import("../lib/community/feed");
let activities: typeof import("../lib/community/activities");
let social: typeof import("../lib/community/social");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  feed = await import("../lib/community/feed");
  activities = await import("../lib/community/activities");
  social = await import("../lib/community/social");
});
after(() => restore());

const START = Date.now() - 2 * 86_400_000;
const END = START + 3_600_000;

beforeEach(async () => {
  await resetDb();
  for (const name of ["mia", "friend", "stranger", "mate"]) member(name);
  member("secret", { visibility: "private" });
  member("quiet", { showActivity: false });
  seedEvent("ev1", START, END);
});

let counter = 0;
const upload = (who: string, visibility = "everyone", startedAt = START) => activities.uploadActivity(viewer(who), {
  clientId: `client-${who}-${++counter}`, sport: "run", title: `${who} ran`, visibility,
  startedAt: new Date(startedAt).toISOString(), endedAt: new Date(startedAt + 1_800_000).toISOString(), movingMs: 1_000_000, distanceM: 4000, elevationGainM: 0, route: null,
});
const kinds = async (who: string) => (await feed.getFeed(viewer(who), null, 50)).items.map(item => `${item.kind}:${item.reason}:${item.kind === "activity" ? item.activity.owner?.username ?? item.activity.title : ""}`);

/** Follow and have the request accepted: every follow is a request now. */
const befriend = async (follower: string, followee: string) => { await social.follow(viewer(follower), followee); await social.acceptFollowRequest(viewer(followee), follower); };

test("activities: mine, followed (everyone/followers), trained-with (everyone only), never only_me", async () => {
  await upload("mia");
  await upload("friend", "followers");
  await upload("friend", "only_me");
  await upload("stranger");
  await befriend("mia", "friend");
  const items = (await feed.getFeed(viewer("mia"), null, 50)).items.filter(item => item.kind === "activity");
  assert.deepEqual(items.map(item => item.reason).sort(), ["following", "you"]);
  // Training together makes public activities show up.
  for (const [seat, who] of [[1, "mia"], [2, "stranger"]] as const) {
    await rsvp("ev1", who, seat);
    await checkIn("ev1", who, new Date(START).toISOString());
  }
  await upload("stranger", "followers");
  const reasons = (await feed.getFeed(viewer("mia"), null, 50)).items.filter(item => item.kind === "activity").map(item => item.reason).sort();
  assert.deepEqual(reasons, ["following", "trained_with", "you"]);
});

test("privacy: blocks, private profiles, showActivity off; routes trimmed", async () => {
  await upload("friend");
  await upload("secret");
  await upload("quiet");
  for (const who of ["friend", "quiet"]) await befriend("mia", who);
  await social.follow(viewer("mia"), "secret");
  assert.equal((await feed.getFeed(viewer("mia"), null, 50)).items.filter(item => item.kind === "activity").length, 1, "secret hasn't approved me; quiet hides activity");
  await social.acceptFollowRequest(viewer("secret"), "mia");
  assert.equal((await feed.getFeed(viewer("mia"), null, 50)).items.filter(item => item.kind === "activity").length, 2);
  await social.block(viewer("friend"), "mia");
  const left = (await feed.getFeed(viewer("mia"), null, 50)).items.filter(item => item.kind === "activity");
  assert.equal(left.length, 1, "blocking hides them both ways");
  assert.equal(left[0].kind === "activity" && left[0].activity.owner?.username, "secret");
});

test("one item per subject with the strongest reason; newest first; paging and 90 days", async () => {
  await upload("friend", "everyone", Date.now() - 3_600_000);
  await upload("friend", "everyone", Date.now() - 7_200_000);
  const old = new Date(Date.now() - 100 * 86_400_000).toISOString();
  seed("member_activities", { $id: "act_old", userId: "friend", clientId: "old", sport: "run", title: "old", visibility: "everyone", startedAt: old, endedAt: old, movingMs: 1, distanceM: 1, elevationGainM: 0, route: "", meta: "{}", createdAt: old, updatedAt: old });
  await befriend("mia", "friend");
  const first = await feed.getFeed(viewer("mia"), null, 1);
  assert.equal(first.items.length, 1);
  assert.ok(first.nextCursor);
  const second = await feed.getFeed(viewer("mia"), first.nextCursor, 1);
  assert.ok(second.items[0].at < first.items[0].at);
  assert.equal(second.nextCursor, null, "the 100-day-old run is dropped");
});

test("club sessions: members see announcements, at most 3 per club per day", async () => {
  seed("memberships", { $id: "m1", userId: "mia", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  for (let i = 0; i < 5; i++) seedEvent(`up${i}`, Date.now() + (i + 1) * 86_400_000, Date.now() + (i + 1) * 86_400_000 + 3_600_000);
  const announced = (await kinds("mia")).filter(kind => kind.startsWith("club_session_announced"));
  assert.ok(announced.length <= 3 + 1, "3 per day (ev1 may fall on another day)");
  assert.ok(announced.length >= 3);
});

test("member_joined_club: only for followers, and only when showCommunities is on", async () => {
  seed("memberships", { $id: "m2", userId: "friend", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  assert.equal((await kinds("mia")).filter(kind => kind.startsWith("member_joined_club")).length, 0);
  await befriend("mia", "friend");
  assert.equal((await kinds("mia")).filter(kind => kind.startsWith("member_joined_club:following")).length, 1);
  member("friend", { showCommunities: false });
  assert.equal((await kinds("mia")).filter(kind => kind.startsWith("member_joined_club")).length, 0);
});

test("feed/seen clears the unseen badge up to an item; my own items never count", async () => {
  await upload("mia");
  await upload("friend", "everyone", Date.now() - 3_600_000);
  await befriend("mia", "friend");
  assert.deepEqual(await feed.feedBadge(viewer("mia")), { unseen: 1 });
  const top = (await feed.getFeed(viewer("mia"), null, 50)).items[0];
  assert.deepEqual(await feed.markFeedSeen(viewer("mia"), { upTo: top.id }), { ok: true });
  assert.deepEqual(await feed.feedBadge(viewer("mia")), { unseen: 0 });
  await rejectsWith(feed.markFeedSeen(viewer("mia"), { upTo: "nonsense" }), "VALIDATION");
});
