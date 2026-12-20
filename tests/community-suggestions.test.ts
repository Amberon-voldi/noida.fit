import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { checkIn, installAppwrite, member, resetDb, seedEvent, viewer } from "./community-harness";

let suggestions: typeof import("../lib/community/suggestions");
let social: typeof import("../lib/community/social");
let settings: typeof import("../lib/community/settings");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  suggestions = await import("../lib/community/suggestions");
  social = await import("../lib/community/social");
  settings = await import("../lib/community/settings");
});
after(() => restore());

const DAY = 86_400_000;

/** Everyone listed checked in to `sessions` sessions together, `daysAgo` days back. */
async function trainTogether(prefix: string, people: string[], sessions: number, daysAgo = 3) {
  for (let i = 0; i < sessions; i++) {
    const start = Date.now() - (daysAgo + i) * DAY;
    seedEvent(`${prefix}${i}`, start, start + 3_600_000);
    for (const who of people) await checkIn(`${prefix}${i}`, who, new Date(start).toISOString());
  }
}

const names = async (who: string) => (await suggestions.suggestions(viewer(who))).people.map(person => `${person.username}:${person.sharedSessions}`);

beforeEach(async () => {
  await resetDb();
  for (const name of ["asha", "ravi", "dev", "neel", "kid"]) member(name);
  member("priya", { visibility: "private" });
});

/** Follow and have the request accepted: every follow is a request now. */
const befriend = async (follower: string, followee: string) => { await social.follow(viewer(follower), followee); await social.acceptFollowRequest(viewer(followee), follower); };

test("2+ shared check-ins in 180 days, most shared first", async () => {
  await trainTogether("a", ["asha", "ravi", "dev"], 2);
  await trainTogether("b", ["asha", "ravi", "neel"], 1);
  await trainTogether("c", ["asha", "neel"], 1, 200);
  assert.deepEqual(await names("asha"), ["ravi:3", "dev:2"]);
});

test("leaves out followed, requested, blocked, undiscoverable, dismissed people and minor–adult pairs", async () => {
  await trainTogether("a", ["asha", "ravi", "dev", "neel", "priya", "kid"], 2);
  assert.deepEqual((await names("asha")).sort(), ["dev:2", "kid:2", "neel:2", "ravi:2"], "private profiles aren't discoverable by default");
  await befriend("asha", "ravi");
  await social.block(viewer("dev"), "asha");
  await settings.updateSettings("neel", { discoverable: false });
  await settings.writeSettings("kid", current => ({ ...current, minor: true }));
  assert.deepEqual(await names("asha"), []);
  await settings.updateSettings("neel", { discoverable: true });
  assert.deepEqual(await suggestions.dismissSuggestion(viewer("asha"), "neel"), { dismissed: true });
  assert.deepEqual(await names("asha"), []);
  assert.deepEqual(await names("kid"), [], "minors aren't suggested adults either");
});
