import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { installAppwrite, member, resetDb, rejectsWith, rowsOf, viewer } from "./community-harness";

let social: typeof import("../lib/community/social");
let activities: typeof import("../lib/community/activities");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  social = await import("../lib/community/social");
  activities = await import("../lib/community/activities");
});
after(() => restore());
beforeEach(async () => {
  await resetDb();
  member("asha");
  member("ravi");
  member("priya", { visibility: "private" });
});

const NOW = Date.now();
const upload = (who: string, visibility: string, clientId = "client-0001") => activities.uploadActivity(viewer(who), {
  clientId, sport: "run", title: "Run", visibility, startedAt: new Date(NOW - 3_600_000).toISOString(), endedAt: new Date(NOW - 3_000_000).toISOString(),
  movingMs: 500_000, distanceM: 1500, elevationGainM: 0, route: null,
});

/** Follow and have the request accepted: every follow is a request now. */
const befriend = async (follower: string, followee: string) => { await social.follow(viewer(follower), followee); await social.acceptFollowRequest(viewer(followee), follower); };

test("following: every follow is a request the person accepts, public profile or private", async () => {
  assert.deepEqual(await social.follow(viewer("asha"), "ravi"), { followState: "requested" });
  assert.deepEqual(await social.follow(viewer("asha"), "ravi"), { followState: "requested" }, "idempotent");
  assert.deepEqual(await social.follow(viewer("asha"), "priya"), { followState: "requested" });
  await rejectsWith(social.follow(viewer("asha"), "asha"), "CANNOT_FOLLOW_SELF");
  await rejectsWith(social.follow(viewer("asha"), "nobody-here"), "NOT_FOUND");
  const counts = await social.profileSocial("asha", "priya");
  assert.deepEqual(counts, { followState: "requested", followsYou: false, requestedYou: false, followersCount: 0, followingCount: 0 }, "requests aren't follows");
  assert.deepEqual(await social.acceptFollowRequest(viewer("ravi"), "asha"), { accepted: true });
  assert.deepEqual(await social.follow(viewer("asha"), "ravi"), { followState: "following" }, "accepted");
});

test("an approved follower sees a private profile's follower-only activities; requests can be declined or followers removed", async () => {
  const { activity } = await upload("priya", "followers");
  await social.follow(viewer("asha"), "priya");
  await rejectsWith(activities.getActivity(viewer("asha"), activity.id), "NOT_FOUND");
  const requests = await social.listFollowRequests(viewer("priya"), null, 20);
  assert.deepEqual(requests.items.map(card => [card.username, card.followState, card.followsYou]), [["asha", "none", false]]);
  assert.deepEqual(await social.acceptFollowRequest(viewer("priya"), "asha"), { accepted: true });
  assert.equal((await activities.getActivity(viewer("asha"), activity.id)).id, activity.id);
  assert.equal((await activities.listPersonActivities(viewer("asha"), "priya", null, 20)).items.length, 1);
  await rejectsWith(activities.listPersonActivities(viewer("ravi"), "priya", null, 20), "NOT_FOUND");
  await rejectsWith(social.listFollows(viewer("ravi"), "priya", "followers", null, 20), "NOT_FOUND");
  assert.deepEqual((await social.listFollows(viewer("asha"), "priya", "followers", null, 20)).items.map(card => card.username), ["asha"]);
  assert.deepEqual(await social.removeFollower(viewer("priya"), "asha"), { removed: true });
  await rejectsWith(activities.getActivity(viewer("asha"), activity.id), "NOT_FOUND");
  await social.follow(viewer("ravi"), "priya");
  assert.deepEqual(await social.declineFollowRequest(viewer("priya"), "ravi"), { declined: true });
  await rejectsWith(social.acceptFollowRequest(viewer("priya"), "ravi"), "NOT_FOUND");
});

test("followers lists carry the viewer's follow state", async () => {
  await befriend("asha", "ravi");
  await befriend("ravi", "asha");
  const list = await social.listFollows(null, "ravi", "followers", null, 20);
  assert.deepEqual(list.items.map(card => card.username), ["asha"]);
  const mine = await social.listFollows(viewer("ravi"), "ravi", "followers", null, 20);
  assert.deepEqual(mine.items.map(card => [card.followState, card.followsYou]), [["following", true]]);
});

test("blocking removes follows both ways, hides each from the other and isn't undone by a follow", async () => {
  await befriend("asha", "ravi");
  await befriend("ravi", "asha");
  const { activity } = await upload("ravi", "everyone");
  await rejectsWith(social.block(viewer("asha"), "asha"), "CANNOT_BLOCK_SELF");
  assert.deepEqual(await social.block(viewer("asha"), "ravi"), { blocked: true });
  assert.equal(rowsOf("follows").length, 0);
  await rejectsWith(social.follow(viewer("ravi"), "asha"), "NOT_FOUND");
  await rejectsWith(activities.getActivity(viewer("asha"), activity.id), "NOT_FOUND");
  await rejectsWith(activities.listPersonActivities(viewer("asha"), "ravi", null, 20), "NOT_FOUND");
  await rejectsWith(social.listFollows(viewer("ravi"), "asha", "followers", null, 20), "NOT_FOUND");
  assert.equal(await social.isBlockedBetween("ravi", "asha"), true, "both directions");
  assert.deepEqual((await social.listBlocked(viewer("asha"), null, 20)).items.map(person => person.username), ["ravi"]);
  assert.deepEqual(await social.unblock(viewer("asha"), "ravi"), { blocked: false });
  assert.equal((await activities.getActivity(viewer("asha"), activity.id)).id, activity.id);
});

test("reports are idempotent per reporter and subject, need a visible subject, and are limited", async () => {
  assert.deepEqual(await social.report(viewer("asha"), { subjectType: "person", subjectId: "ravi", reason: "spam" }), { reported: true });
  assert.deepEqual(await social.report(viewer("asha"), { subjectType: "person", subjectId: "ravi", reason: "harassment" }), { reported: true });
  assert.equal(rowsOf("reports").length, 1);
  const stored = rowsOf("reports")[0];
  assert.equal(stored.subjectOwnerId, "ravi");
  assert.match(String(stored.snapshot), /Ravi/);
  await rejectsWith(social.report(viewer("asha"), { subjectType: "person", subjectId: "nobody-here", reason: "spam" }), "NOT_FOUND");
  await rejectsWith(social.report(viewer("asha"), { subjectType: "person", subjectId: "ravi", reason: "boring" }), "VALIDATION");
  const { activity } = await upload("ravi", "only_me");
  await rejectsWith(social.report(viewer("asha"), { subjectType: "activity", subjectId: activity.id, reason: "spam" }), "NOT_FOUND");
});

test("following more than 200 people a day is FOLLOW_LIMIT", async () => {
  for (let i = 0; i < 201; i++) member(`runner-${String(i).padStart(3, "0")}`);
  for (let i = 0; i < 200; i++) await social.follow(viewer("asha"), `runner-${String(i).padStart(3, "0")}`);
  await rejectsWith(social.follow(viewer("asha"), "runner-200"), "FOLLOW_LIMIT");
});

test("scanning someone's .fit card QR finds their profile; blocks and junk don't", async () => {
  const participation = await import("../lib/services/participation");
  const { seed } = await import("./community-harness");
  // The harness gives asha and ravi the same made-up .fit ID; ravi gets his own.
  member("ravi", { fitnessId: "NF-0123456789ABCDEF" });
  seed("fitness_ids", { $id: "ravi", userId: "ravi", status: "active", publicId: "NF-0123456789ABCDEF" });
  const { token } = await participation.createParticipantCheckInToken("ravi");
  assert.deepEqual(await social.personFromCode(viewer("asha"), `NF-CHECKIN:${token}`), { username: "ravi" });
  await rejectsWith(social.personFromCode(viewer("asha"), "https://example.com"), "CODE_INVALID");
  await social.block(viewer("ravi"), "asha");
  await rejectsWith(social.personFromCode(viewer("asha"), `NF-CHECKIN:${token}`), "NOT_FOUND");
});
