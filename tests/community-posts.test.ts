import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { checkIn, installAppwrite, member, pushes, resetDb, rejectsWith, rowsOf, rsvp, seedEvent, viewer } from "./community-harness";

let posts: typeof import("../lib/community/session-posts");
let engagement: typeof import("../lib/community/engagement");
let notifications: typeof import("../lib/community/notify");
let activities: typeof import("../lib/community/activities");
let social: typeof import("../lib/community/social");
let settings: typeof import("../lib/community/settings");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  posts = await import("../lib/community/session-posts");
  engagement = await import("../lib/community/engagement");
  notifications = await import("../lib/community/notify");
  activities = await import("../lib/community/activities");
  social = await import("../lib/community/social");
  settings = await import("../lib/community/settings");
});
after(() => restore());

const START = Date.now() - 5 * 3_600_000;
const END = START + 3_600_000;
const event = async () => (await (await import("../lib/data")).getEventAnyStatus("ev1"))!;

beforeEach(async () => {
  await resetDb();
  for (const name of ["asha", "ravi", "neel", "dev"]) member(name);
  member("priya", { visibility: "private" });
  member("neel", { showActivity: false });
  seedEvent("ev1", START, END);
  let seat = 1;
  for (const name of ["asha", "ravi", "priya", "neel"]) {
    await rsvp("ev1", name, seat++);
    await checkIn("ev1", name, new Date(START + seat * 60_000).toISOString());
  }
  await rsvp("ev1", "guest.abc123", seat, {});
  await checkIn("ev1", "guest.abc123", new Date(START).toISOString());
});

const link = (who: string, distance = 1000) => activities.uploadActivity(viewer(who), {
  clientId: `client-${who}-${distance}`, sport: "run", title: `${who}'s run`, visibility: "everyone", eventId: "ev1",
  startedAt: new Date(START).toISOString(), endedAt: new Date(END).toISOString(), movingMs: 1_800_000, distanceM: distance, elevationGainM: 0, route: null,
});

/** Follow and have the request accepted: every follow is a request now. */
const befriend = async (follower: string, followee: string) => { await social.follow(viewer(follower), followee); await social.acceptFollowRequest(viewer(followee), follower); };

test("a post is built once check-in has closed and someone checked in, and tells the people checked in", async () => {
  seedEvent("future", Date.now() - 30 * 60_000, Date.now() + 30 * 60_000);
  const future = (await (await import("../lib/data")).getEventAnyStatus("future"))!;
  assert.equal(await posts.ensureSessionPost(future), null, "not before check-in closes");
  seedEvent("empty", START, END);
  assert.equal(await posts.ensureSessionPost((await (await import("../lib/data")).getEventAnyStatus("empty"))!), null, "nobody checked in");
  const row = await posts.ensureSessionPost(await event());
  assert.ok(row?.$id.startsWith("sp_"));
  assert.equal((await posts.ensureSessionPost(await event()))?.$id, row!.$id, "one per event");
  const ready = rowsOf("notifications").filter(item => item.kind === "session_post_ready").map(item => item.userId).sort();
  assert.deepEqual(ready, ["asha", "neel", "priya", "ravi"], "guests have no account to notify");
});

test("attendees are only people the viewer could see; the rest are counted as hidden", async () => {
  const row = (await posts.ensureSessionPost(await event()))!;
  await link("asha", 2000);
  const post = await posts.getSessionPost(null, row.$id);
  assert.equal(post.checkedInCount, 5);
  assert.deepEqual(post.attendees.map(attendee => attendee.person.username), ["asha", "ravi"]);
  assert.equal(post.hiddenAttendees, 3, "private profile, showActivity off and the guest");
  assert.equal(post.attendees[0].activity?.distanceM, 2000);
  assert.deepEqual(post.totals, { activities: 1, distanceM: 2000, movingMs: 1_800_000 });
  assert.equal(post.club.name, "Dawn Runners");
  await settings.writeSettings("ravi", current => ({ ...current, appearInSessionPosts: false }));
  await social.block(viewer("dev"), "asha");
  const forDev = await posts.getSessionPost(viewer("dev"), row.$id);
  assert.deepEqual(forDev.attendees.map(attendee => attendee.person.username), [], "blocked and opted out");
  const forRavi = await posts.getSessionPost(viewer("ravi"), row.$id);
  assert.ok(forRavi.attendees.some(attendee => attendee.person.username === "ravi"), "you always see yourself");
});

test("totals include hidden members' distance only once 3 activities are linked", async () => {
  const row = (await posts.ensureSessionPost(await event()))!;
  await link("asha", 1000);
  await activities.uploadActivity(viewer("priya"), { clientId: "client-priya-1", sport: "run", title: "x", visibility: "only_me", eventId: "ev1", startedAt: new Date(START).toISOString(), endedAt: new Date(END).toISOString(), movingMs: 1000, distanceM: 3000, elevationGainM: 0, route: null });
  assert.equal((await posts.getSessionPost(null, row.$id)).totals.distanceM, 1000);
  await link("ravi", 500);
  assert.equal((await posts.getSessionPost(null, row.$id)).totals.distanceM, 4500);
});

test("kudos: idempotent, not on your own activity, grouped into one notification, hidden across blocks", async () => {
  const { activity } = await link("ravi");
  await rejectsWith(engagement.giveKudos(viewer("ravi"), "activity", activity.id), "OWN_ACTIVITY");
  const first = await engagement.giveKudos(viewer("asha"), "activity", activity.id);
  assert.deepEqual([first.kudos.count, first.kudos.mine], [1, true]);
  assert.equal((await engagement.giveKudos(viewer("asha"), "activity", activity.id)).kudos.count, 1);
  await engagement.giveKudos(viewer("dev"), "activity", activity.id);
  const grouped = rowsOf("notifications").filter(row => row.userId === "ravi" && row.kind === "kudos");
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].actorsCount, 2);
  const list = await notifications.listNotifications(viewer("ravi"), null, 20);
  const kudos = list.items.find(item => item.kind === "kudos")!;
  assert.deepEqual(kudos.actors.map(actor => actor.username), ["dev", "asha"]);
  assert.equal(kudos.path, `/activity/${activity.id}`);
  await social.block(viewer("ravi"), "dev");
  assert.deepEqual((await engagement.listKudos(viewer("ravi"), "activity", activity.id, null, 20)).items.map(person => person.username), ["asha"], "blocking removes kudos between them");
  const removed = await engagement.removeKudos(viewer("asha"), "activity", activity.id);
  assert.deepEqual([removed.kudos.count, removed.kudos.mine], [0, false]);
  await rejectsWith(engagement.giveKudos(viewer("dev"), "activity", activity.id), "NOT_FOUND");
});

test("comments: idempotent per clientId, owner's commentsFrom, moderation, deletion rights and rate limits", async () => {
  const { activity } = await link("ravi");
  const posted = await engagement.postComment(viewer("asha"), "activity", activity.id, { body: "Strong finish!", clientId: "tap-0001" });
  assert.equal(posted.commentsCount, 1);
  assert.equal(posted.comment.mine, true);
  assert.equal((await engagement.postComment(viewer("asha"), "activity", activity.id, { body: "Strong finish!", clientId: "tap-0001" })).comment.id, posted.comment.id, "a double tap posts once");
  await rejectsWith(engagement.postComment(viewer("asha"), "activity", activity.id, { body: "", clientId: "tap-0002" }), "VALIDATION");
  await rejectsWith(engagement.postComment(viewer("asha"), "activity", activity.id, { body: "cheap casino here", clientId: "tap-0003" }), "COMMENT_BLOCKED");
  member("newbie", { memberSince: new Date().toISOString() });
  await rejectsWith(engagement.postComment(viewer("newbie"), "activity", activity.id, { body: "see www.example.com", clientId: "tap-0004" }), "COMMENT_BLOCKED");
  assert.equal(rowsOf("notifications").filter(row => row.userId === "ravi" && row.kind === "comment").length, 1);
  await engagement.postComment(viewer("dev"), "activity", activity.id, { body: "Nice", clientId: "tap-0005" });
  assert.equal(rowsOf("notifications").filter(row => row.userId === "asha" && row.kind === "comment_reply").length, 1);
  const listed = await engagement.listComments(viewer("ravi"), "activity", activity.id, null, 20);
  assert.deepEqual(listed.items.map(comment => [comment.author.username, comment.canDelete]), [["asha", true], ["dev", true]], "oldest first; the owner can delete");
  await rejectsWith(engagement.deleteComment(viewer("dev"), posted.comment.id), "FORBIDDEN");
  assert.deepEqual(await engagement.deleteComment(viewer("asha"), posted.comment.id), { deleted: true, commentsCount: 1 });
  await settings.updateSettings("ravi", { commentsFrom: "followers" });
  await rejectsWith(engagement.postComment(viewer("asha"), "activity", activity.id, { body: "Hi", clientId: "tap-0006" }), "COMMENTS_CLOSED");
  await befriend("asha", "ravi");
  await engagement.postComment(viewer("asha"), "activity", activity.id, { body: "Hi", clientId: "tap-0006" });
  for (let i = 0; i < 7; i++) await engagement.postComment(viewer("asha"), "activity", activity.id, { body: `again ${i}`, clientId: `burst-${i}000` });
  await rejectsWith(engagement.postComment(viewer("asha"), "activity", activity.id, { body: "one more", clientId: "burst-9999" }), "RATE_LIMITED");
});

test("three different reports hide a comment until an admin reviews it", async () => {
  const { activity } = await link("ravi");
  const { comment } = await engagement.postComment(viewer("asha"), "activity", activity.id, { body: "rude words", clientId: "tap-0001" });
  for (const reporter of ["ravi", "dev", "neel"]) await social.report(viewer(reporter), { subjectType: "comment", subjectId: comment.id, reason: "harassment" });
  assert.equal((await engagement.listComments(null, "activity", activity.id, null, 20)).items.length, 0);
});

test("deleting an activity deletes its kudos and comments", async () => {
  const { activity } = await link("ravi");
  await engagement.giveKudos(viewer("asha"), "activity", activity.id);
  await engagement.postComment(viewer("asha"), "activity", activity.id, { body: "Nice", clientId: "tap-0001" });
  await activities.deleteActivity(viewer("ravi"), activity.id);
  assert.equal(rowsOf("kudos").length, 0);
  assert.equal(rowsOf("comments").length, 0);
});

test("session posts take kudos and comments; their club's organizers moderate", async () => {
  const row = (await posts.ensureSessionPost(await event()))!;
  await engagement.giveKudos(viewer("asha"), "session_post", row.$id);
  const { comment } = await engagement.postComment(viewer("asha"), "session_post", row.$id, { body: "What a morning", clientId: "tap-0001" });
  const post = await posts.getSessionPost(viewer("asha"), row.$id);
  assert.deepEqual([post.kudos.count, post.kudos.mine, post.commentsCount], [1, true, 1]);
  member("organizer");
  assert.deepEqual(await engagement.deleteComment(viewer("organizer"), comment.id), { deleted: true, commentsCount: 0 });
});

test("notifications: read up to one, or all; push respects settings and quiet hours", async () => {
  const noonIst = Date.parse("2026-12-10T06:30:00.000Z");
  const nightIst = Date.parse("2026-12-10T18:00:00.000Z");
  assert.equal(notifications.inQuietHours(noonIst), false);
  assert.equal(notifications.inQuietHours(nightIst), true);
  process.env.EXPO_PUSH_ENABLED = "true";
  try {
    await notifications.registerDevice(viewer("ravi"), { expoPushToken: "ExponentPushToken[abcdefgh1234]", platform: "android" });
    await rejectsWith(notifications.registerDevice(viewer("ravi"), { expoPushToken: "nope", platform: "android" }), "VALIDATION");
    await notifications.notify("ravi", "follow", "asha", { subject: { type: "person", id: "asha" } }, noonIst);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].to, "ExponentPushToken[abcdefgh1234]");
    await notifications.notify("ravi", "follow", "dev", { subject: { type: "person", id: "dev" } }, nightIst);
    assert.equal(pushes.length, 1, "quiet hours");
    await notifications.notify("ravi", "session_post_ready", null, { subject: { type: "session_post", id: "sp_x" } }, nightIst);
    assert.equal(pushes.length, 2, "recaps may arrive at night");
    await settings.updateSettings("ravi", { notify: { follows: false } });
    await notifications.notify("ravi", "follow", "neel", { subject: { type: "person", id: "neel" } }, noonIst);
    assert.equal(pushes.length, 2, "the follows toggle is off");
    member("ravi", { notifications: false });
    await notifications.notify("ravi", "session_post_ready", null, {}, noonIst);
    assert.equal(pushes.length, 2, "notifications are off on the profile");
    await notifications.removeDevice(viewer("ravi"), { expoPushToken: "ExponentPushToken[abcdefgh1234]" });
    assert.equal(rowsOf("push_devices").length, 0);
  } finally {
    delete process.env.EXPO_PUSH_ENABLED;
  }
  const list = await notifications.listNotifications(viewer("ravi"), null, 20);
  assert.equal(list.unread, 5);
  const follow = list.items.find(item => item.kind === "follow")!;
  assert.deepEqual(follow.subject, { type: "person", id: follow.actors[0].username }, "people are named by username");
  const oldest = list.items.at(-1)!;
  assert.deepEqual(await notifications.markRead(viewer("ravi"), { upTo: oldest.id }), { unread: list.items.filter(item => item.at > oldest.at).length });
  assert.deepEqual(await notifications.markRead(viewer("ravi"), {}), { unread: 0 });
});
