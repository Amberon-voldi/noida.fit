import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { checkIn, installAppwrite, member, rejectsWith, resetDb, rowsOf, rsvp, seed, seedEvent, viewer } from "./community-harness";

let challenges: typeof import("../lib/community/challenges");
let activities: typeof import("../lib/community/activities");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  challenges = await import("../lib/community/challenges");
  activities = await import("../lib/community/activities");
});
after(() => restore());

let START = 0;
let END = 0;
let MONTH = "";

beforeEach(async () => {
  await resetDb();
  challenges.clearChallengeCache();
  MONTH = challenges.istMonth();
  // Inside this IST month, a few hours back where possible.
  START = Math.max(Date.parse(challenges.monthBounds(MONTH).startsAt) + 60_000, Date.now() - 5 * 3_600_000);
  END = Math.min(START + 3_600_000, Date.now() - 60_000);
  for (const name of ["asha", "ravi", "dev", "organizer"]) member(name);
  member("quiet", { showActivity: false });
  seedEvent("ev1", START, END);
  let seat = 1;
  for (const who of ["asha", "ravi", "quiet", "guest.abc123"]) {
    await rsvp("ev1", who, seat++);
    await checkIn("ev1", who, new Date(START).toISOString());
  }
});

let counter = 0;
const run = (who: string, distanceM: number, visibility = "everyone", sport = "run", steps?: number) => activities.uploadActivity(viewer(who), {
  clientId: `client-${++counter}-${who}`, sport, title: "run", visibility, eventId: "ev1", ...(steps === undefined ? {} : { steps }),
  startedAt: new Date(START).toISOString(), endedAt: new Date(END).toISOString(), movingMs: 60_000, distanceM, elevationGainM: 0, route: null,
});
const set = (body: unknown, who = "organizer", month = MONTH) => challenges.putChallenge(viewer(who), "dawn-runners", month, body);

test("organizers only, open months only, validated targets", async () => {
  await rejectsWith(set({ title: "Lots of runs", metric: "sessions", target: 10 }, "asha"), "FORBIDDEN");
  await rejectsWith(set({ title: "Lots of runs", metric: "sessions", target: 10 }, "organizer", "2020-01"), "MONTH_CLOSED");
  await rejectsWith(set({ title: "Lots of runs", metric: "distance", target: 500 }), "VALIDATION");
  await rejectsWith(set({ title: "Lots of runs", metric: "sessions", target: 100_001 }), "VALIDATION");
  await rejectsWith(set({ title: "Lots of runs", metric: "sessions", target: 10 }, "organizer", "2026-13"), "VALIDATION");
  const { challenge } = await set({ title: "Lots of runs", metric: "sessions", target: 10 });
  assert.equal(challenge.month, MONTH);
  assert.equal(challenge.club.name, "Dawn Runners");
  assert.deepEqual(await challenges.deleteChallenge(viewer("organizer"), "dawn-runners", MONTH), { deleted: true });
  assert.deepEqual(await challenges.getClubChallenge(null, "dawn-runners", null), { challenge: null });
});

test("sessions: each check-in counts, guests anonymously; completion notifies contributors once", async () => {
  const { challenge } = await set({ title: "Four check-ins", metric: "sessions", target: 4 });
  assert.equal(challenge.progress, 4);
  assert.equal(challenge.percent, 100);
  assert.equal(challenge.contributorsCount, 3, "the guest counts toward the total only");
  assert.ok(challenge.completedAt);
  assert.deepEqual(rowsOf("notifications").filter(row => row.kind === "challenge_completed").map(row => row.userId).sort(), ["asha", "quiet", "ravi"]);
  challenges.clearChallengeCache();
  await challenges.getClubChallenge(viewer("asha"), "dawn-runners", MONTH);
  assert.equal(rowsOf("notifications").filter(row => row.kind === "challenge_completed").length, 3, "once");
  await rejectsWith(set({ title: "Far", metric: "distance", target: 10_000 }), "METRIC_LOCKED");
});

test("distance: the longest linked activity per member and event, sports permitting, only if checked in", async () => {
  await rsvp("ev1", "dev", 9);
  await run("asha", 5000);
  await run("asha", 7000);
  await run("ravi", 3000, "only_me");
  await run("quiet", 2000);
  await run("dev", 9000);
  await run("asha", 1000, "everyone", "walk");
  const { challenge } = await set({ title: "Far", metric: "distance", target: 100_000, sports: ["run"] });
  assert.equal(challenge.progress, 7000 + 3000 + 2000, "dev wasn't checked in");
  assert.equal(challenge.percent, 12);
  const { challenge: mine } = await challenges.getClubChallenge(viewer("ravi"), "dawn-runners", MONTH);
  assert.deepEqual(mine?.mine, { progress: 3000, rank: 2 });
  const page = await challenges.listContributions(viewer("dev"), challenge.id, null, 20);
  assert.deepEqual(page.items.map(item => [item.person.username, item.progress, item.rank]), [["asha", 7000, 1]]);
  assert.equal(page.others, 2, "only_me and showActivity: false are counted, not named");
});

test("steps: the linked activity with the most steps per member and event; no count adds nothing", async () => {
  await rejectsWith(set({ title: "Steps", metric: "steps", target: 999 }), "VALIDATION");
  await run("asha", 5000, "everyone", "run", 600);
  await run("asha", 7000, "everyone", "walk", 800);
  await run("ravi", 3000, "everyone", "run");
  await run("quiet", 2000, "everyone", "run", 400);
  const { challenge } = await set({ title: "Steps", metric: "steps", target: 1000 });
  assert.equal(challenge.metric, "steps");
  assert.equal(challenge.progress, 800 + 400);
  assert.equal(challenge.contributorsCount, 2, "ravi's run had no step count");
  assert.ok(challenge.completedAt);
  const { challenge: walks } = await set({ title: "Steps", metric: "steps", target: 1000, sports: ["run"] });
  assert.equal(walks.progress, 600 + 400, "sports narrow steps too");
});

test("past challenges and my clubs' challenges", async () => {
  seed("challenges", { $id: challenges.challengeId("dawn-runners", "2026-01"), communitySlug: "dawn-runners", month: "2026-01", title: "Old one", metric: "sessions", target: 5, sports: "", createdBy: "organizer", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
  await set({ title: "This month", metric: "sessions", target: 50 });
  assert.deepEqual((await challenges.listClubChallenges(null, "dawn-runners", null, 20)).items.map(item => item.title), ["Old one"]);
  assert.deepEqual(await challenges.myChallenges(viewer("asha")), { challenges: [] });
  seed("memberships", { $id: "m1", userId: "asha", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  assert.deepEqual((await challenges.myChallenges(viewer("asha"))).challenges.map(item => item.title), ["This month"]);
  await rejectsWith(challenges.getClubChallenge(null, "nope", null), "NOT_FOUND");
});
