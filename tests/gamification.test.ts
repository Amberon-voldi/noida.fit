import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createRequire } from "node:module";
import type { Event } from "../types/event";
import type { Participation } from "../types/platform";

// Isolated Appwrite transport: no credentials, accounts or live reads.
let achievements: typeof import("../lib/achievements");
let leaderboard: typeof import("../lib/leaderboard");
const originalFetch = globalThis.fetch;
const rows = new Map<string, Record<string, unknown>[]>();
const accounts = new Map<string, { name: string; prefs: Record<string, unknown>; status?: boolean }>();

before(async () => {
  // node/tsx resolves Next's client entries; give the data layer a request-free connection().
  const require = createRequire(import.meta.url);
  const serverPath = require.resolve("next/server");
  require.cache[serverPath] = { id: serverPath, filename: serverPath, loaded: true, exports: { ...require("next/server"), connection: async () => undefined } } as NodeJS.Module;
  Object.assign(process.env, {
    NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "gamification-test",
    APPWRITE_KEY: "synthetic-key", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "gamification-test",
    ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(key => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${key}`, key.toLowerCase()])),
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://appwrite.test", "tests never contact a real backend");
    assert.equal(init?.method ?? "GET", "GET", "leaderboards only read");
    const user = /^\/v1\/users\/([^/]+)$/.exec(url.pathname);
    if (user) {
      const account = accounts.get(user[1]);
      return account ? Response.json({ $id: user[1], status: account.status ?? true, name: account.name, prefs: account.prefs, labels: [] }) : Response.json({ code: 404, type: "user_not_found", message: "absent" }, { status: 404 });
    }
    const match = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname);
    assert.ok(match, `Unexpected SDK request: ${url.pathname}`);
    const [, collection, id] = match;
    const current = rows.get(collection) ?? [];
    if (id) {
      const row = current.find(item => item.$id === id);
      return row ? Response.json(row) : Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
    }
    const queries = [...url.searchParams.values()].map(value => JSON.parse(value) as { method: string; attribute: string; values: unknown[] });
    const documents = current.filter(row => queries.every(query => {
      const value = row[query.attribute];
      if (query.method === "equal") return query.values.includes(value);
      if (query.method === "greaterThanEqual") return String(value) >= String(query.values[0]);
      if (query.method === "lessThan") return String(value) < String(query.values[0]);
      return true;
    }));
    return Response.json({ total: documents.length, documents });
  };
  achievements = await import("../lib/achievements");
  leaderboard = await import("../lib/leaderboard");
});
after(() => { globalThis.fetch = originalFetch; });

/** An event starting at an India-time clock time on an India date. */
function event(id: string, istStart: string, extra: Partial<Event> = {}): Event {
  const startsAt = new Date(`${istStart}+05:30`).toISOString();
  return {
    id, slug: id, title: `Event ${id}`, category: "running", communitySlug: "club-a", communityName: "Club A", venueSlug: "v", venueName: "Venue",
    sector: "Sector 21", date: istStart.slice(0, 10), startsAt, endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
    startTime: "", endTime: "", price: "FREE", description: "", featured: false, attendeesCount: 0, status: "published", ...extra,
  };
}
let sequence = 0;
function attended(e: Event, extra: Partial<Participation> = {}): Participation {
  return { id: `p${++sequence}`, userId: "member", eventId: e.id, activityId: e.activityId ?? e.category, title: e.title, occurredAt: e.startsAt!, source: "organizer_checkin", status: "verified", ...extra };
}
const badge = (list: import("../lib/achievements").BadgeStatus[], id: string) => list.find(item => item.id === id)!;

test("India weeks start Monday 00:00 IST and event hours read India time", () => {
  const { indiaWeekStart, indiaStartHour } = achievements;
  // Sunday 23:59 IST and Monday 00:01 IST fall in different weeks, though both are Sunday in UTC.
  assert.notEqual(indiaWeekStart(Date.parse("2026-11-22T23:59:00+05:30")), indiaWeekStart(Date.parse("2026-11-23T00:01:00+05:30")));
  assert.equal(new Date(indiaWeekStart(Date.parse("2026-11-26T12:00:00+05:30"))).toISOString(), "2026-11-22T18:30:00.000Z");
  assert.equal(indiaStartHour({ startsAt: "2026-11-23T00:30:00.000Z", startTime: "" }), 6);
  assert.equal(indiaStartHour({ startsAt: "junk", startTime: "06:45 PM" }), 18);
  assert.equal(indiaStartHour({ startsAt: undefined, startTime: "12:15 AM" }), 0);
  assert.equal(indiaStartHour({ startsAt: undefined, startTime: "TBA" }), null);
});

test("badges come only from verified, past participations joined with their events", () => {
  const early = event("early", "2026-11-02T05:30:00", { communitySlug: "club-a", category: "running" });
  const night = event("night", "2026-11-10T19:00:00", { communitySlug: "club-b", category: "sports", tags: ["Laser Tag"] });
  const third = event("third", "2026-11-17T07:00:00", { communitySlug: "club-c", category: "wellness" });
  const notYet = event("rsvp-only", "2026-11-18T18:00:00", { communitySlug: "club-d", category: "cycling", tags: ["laser-tag"] });
  const future = event("future", "2026-12-20T05:00:00");
  const now = new Date("2026-11-20T12:00:00+05:30");
  const list = achievements.computeBadges([
    attended(early), attended(night), attended(third),
    attended(third, { occurredAt: "2026-11-17T09:00:00+05:30" }), // a repaired duplicate counts once
    attended(notYet, { status: "self_reported" }), attended(notYet, { status: "pending" }),
    attended(future), // a record dated in the future is ignored
  ], [early, night, third, notYet, future], now);

  assert.equal(list.length, 12);
  assert.deepEqual(badge(list, "first-check-in"), { ...badge(list, "first-check-in"), earned: true, earnedAt: early.startsAt, progress: 1 });
  assert.deepEqual({ earned: badge(list, "events-5").earned, progress: badge(list, "events-5").progress, target: badge(list, "events-5").target }, { earned: false, progress: 3, target: 5 });
  assert.equal(badge(list, "early-bird").earnedAt, early.startsAt, "05:30 is before 7 AM");
  assert.equal(badge(list, "night-owl").earnedAt, night.startsAt, "7 PM is 6 PM or later");
  assert.equal(badge(list, "laser-legend").earnedAt, night.startsAt, "tags match however they are written");
  assert.equal(badge(list, "club-hopper").earnedAt, third.startsAt, "the third different club earns it");
  assert.equal(badge(list, "explorer").earnedAt, third.startsAt);
  assert.equal(badge(list, "streak-2").earnedAt, night.startsAt, "the second week in a row earns it");
  assert.deepEqual({ earned: badge(list, "streak-4").earned, progress: badge(list, "streak-4").progress }, { earned: false, progress: 3 });
  assert.ok(!badge(list, "streak-4").earnedAt);
  assert.deepEqual(achievements.earnedBadges(list).map(item => item.id), ["first-check-in", "early-bird", "night-owl", "laser-legend", "club-hopper", "explorer", "streak-2"]);

  // 07:00 is not early; 17:59 is not late; an unpublished event still counts towards totals.
  const edge = achievements.computeBadges([attended(third), attended(event("evening", "2026-11-18T17:59:00")), { ...attended(event("gone", "2026-11-19T06:00:00")), eventId: "gone" }], [third], now);
  assert.equal(badge(edge, "early-bird").earned, false);
  assert.equal(badge(edge, "night-owl").earned, false);
  assert.equal(badge(edge, "first-check-in").progress, 1);
  assert.equal(badge(edge, "events-5").progress, 3);
  assert.equal(achievements.computeBadges([], [], now).filter(item => item.earned).length, 0);
});

test("streak badges need consecutive India weeks; a gap restarts the run", () => {
  const weeks = [0, 1, 3, 4, 5, 6, 7, 8, 9, 10].map(week => event(`w${week}`, new Date(Date.parse("2026-08-03T06:00:00+05:30") + week * 7 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 19)));
  const list = achievements.computeBadges(weeks.map(e => attended(e)), weeks, new Date("2026-11-30T12:00:00+05:30"));
  assert.equal(badge(list, "streak-2").earnedAt, weeks[1].startsAt);
  assert.equal(badge(list, "streak-4").earnedAt, weeks[5].startsAt, "weeks 3–6 make the first 4-week run");
  assert.equal(badge(list, "streak-8").earnedAt, weeks[9].startsAt);
  assert.equal(badge(list, "events-10").earnedAt, weeks[9].startsAt);
  assert.equal(badge(list, "events-25").progress, 10);
});

test("the streak nudge protects a live streak with this week's sessions, preferring the member's own", () => {
  const now = new Date("2026-11-25T09:00:00+05:30"); // Wednesday
  const lastWeek = ["2026-11-17T06:00:00+05:30", "2026-11-10T06:00:00+05:30"];
  const upcoming = [
    event("past", "2026-11-24T06:00:00"),
    event("demo", "2026-11-25T18:00:00", { demo: true }),
    event("other-soon", "2026-11-26T06:00:00", { communitySlug: "club-x" }),
    event("mine-later", "2026-11-29T07:00:00", { communitySlug: "club-a" }),
    event("draft", "2026-11-26T07:00:00", { status: "draft" }),
    event("next-week-mine", "2026-12-01T06:00:00", { communitySlug: "club-a" }),
    event("going", "2026-11-28T06:00:00", { communitySlug: "club-y" }),
  ];
  assert.deepEqual(achievements.streakState(lastWeek, now), { streakWeeks: 2, checkedInThisWeek: false });
  const keep = achievements.streakNudge({ dates: lastWeek, upcoming, clubSlugs: ["club-a"], goingIds: ["going"], now });
  assert.equal(keep.kind, "keep");
  assert.equal(keep.streakWeeks, 2);
  assert.equal(keep.weekEndsAt, "2026-11-29T18:29:59.999Z", "Sunday 23:59:59 India time");
  assert.deepEqual(keep.events.map(item => item.id), ["going", "mine-later"], "going first, then their club, both before Sunday");
  assert.deepEqual(keep.events.map(item => [item.going, item.club]), [[true, false], [false, true]]);

  const noneThisWeek = achievements.streakNudge({ dates: lastWeek, upcoming: upcoming.filter(item => item.id === "next-week-mine" || item.id === "demo"), clubSlugs: [], now });
  assert.deepEqual(noneThisWeek.events.map(item => item.id), ["next-week-mine"], "with nothing left this week, the soonest after it");

  const fresh = achievements.streakNudge({ dates: [], upcoming, now });
  assert.equal(fresh.kind, "start");
  assert.deepEqual(fresh.events.map(item => item.id), ["other-soon", "going"], "no preferences: simply the soonest");

  const broken = achievements.streakNudge({ dates: ["2026-11-03T06:00:00+05:30"], upcoming, now });
  assert.deepEqual({ kind: broken.kind, streakWeeks: broken.streakWeeks }, { kind: "start", streakWeeks: 0 }, "a missed week ends the streak");

  const safe = achievements.streakNudge({ dates: [...lastWeek, "2026-11-24T06:30:00+05:30"], upcoming, now });
  assert.deepEqual({ kind: safe.kind, streakWeeks: safe.streakWeeks, events: safe.events }, { kind: "safe", streakWeeks: 3, events: [] });
});

test("leaderboard ranking: opt-in only, one credit per event, ties to whoever got there first", () => {
  const row = (id: string, userId: string, eventId: string, occurredAt: string) => ({ id, userId, eventId, occurredAt });
  const data = [
    row("1", "asha", "e1", "2026-11-03T01:00:00Z"), row("2", "asha", "e2", "2026-11-10T01:00:00Z"),
    row("3", "bala", "e1", "2026-11-03T01:00:00Z"), row("4", "bala", "e3", "2026-11-08T01:00:00Z"),
    row("5", "bala", "e3", "2026-11-09T01:00:00Z"), // repaired duplicate for the same event
    row("6", "chen", "e1", "2026-11-03T01:00:00Z"), row("7", "chen", "e2", "2026-11-04T01:00:00Z"), row("8", "chen", "e3", "2026-11-05T01:00:00Z"),
    row("9", "dev", "e2", "2026-11-04T01:00:00Z"),
    row("10", "guest.abc", "e1", "2026-11-03T01:00:00Z"), row("11", "guest.abc", "e2", "2026-11-03T02:00:00Z"), row("12", "guest.abc", "e3", "2026-11-03T03:00:00Z"),
  ];
  assert.deepEqual(leaderboard.rankAllMembers(data).map(item => [item.userId, item.count]), [["chen", 3], ["bala", 2], ["asha", 2], ["dev", 1]], "bala reached 2 before asha; guests never rank");
  const optedIn = new Set(["bala", "asha", "dev"]);
  assert.deepEqual(leaderboard.rankMembers(data, userId => optedIn.has(userId)).map(item => item.userId), ["bala", "asha", "dev"], "chen is left out and takes no place");
  assert.deepEqual(leaderboard.rankMembers(data, () => false), []);
  assert.equal(leaderboard.rankMembers(data, () => true, 2).length, 2);

  const events = [{ id: "e1", communitySlug: "runners", demo: false }, { id: "e2", communitySlug: "riders", demo: false }, { id: "e3", communitySlug: "riders", demo: false }, { id: "e4", communitySlug: "sample", demo: true }];
  assert.deepEqual(leaderboard.rankClubs([...data.slice(0, 9), row("13", "asha", "e4", "2026-11-11T00:00:00Z")], events).map(item => [item.slug, item.count]), [["riders", 5], ["runners", 3]], "demo clubs never rank");
  assert.deepEqual(leaderboard.rankClubs([row("1", "a", "e1", "2026-11-02T00:00:00Z"), row("2", "b", "e2", "2026-11-03T00:00:00Z")], events).map(item => item.slug), ["runners", "riders"], "a tie goes to the club that got there first");
});

test("steps leaderboard: weekly totals, no only-me activities or guests, ties to whoever got there first", () => {
  const row = (userId: string, steps: number, startedAt: string, extra: { eventId?: string; visibility?: string } = {}) => ({ userId, steps, startedAt, ...extra });
  const rows = [
    row("asha", 4000, "2026-12-14T01:00:00Z", { eventId: "e1" }), row("asha", 3000, "2026-12-15T01:00:00Z"),
    row("bala", 7000, "2026-12-14T02:00:00Z", { eventId: "e1" }),
    row("chen", 9000, "2026-12-14T03:00:00Z", { visibility: "only_me" }), row("chen", 0, "2026-12-14T04:00:00Z"),
    row("guest.abc", 20000, "2026-12-14T05:00:00Z", { eventId: "e1" }),
  ];
  assert.deepEqual(leaderboard.rankSteps(rows, item => item.userId).map(item => [item.key, item.count]), [["bala", 7000], ["asha", 7000]], "bala reached 7,000 first");
  assert.deepEqual(leaderboard.rankSteps(rows, item => item.eventId ? "runners" : undefined).map(item => [item.key, item.count]), [["runners", 11000]]);
  const week = leaderboard.indiaWeek(new Date("2026-12-15T12:00:00Z"));
  assert.equal(week.start.toISOString(), "2026-12-13T18:30:00.000Z", "Monday 00:00 India time");
  assert.equal(week.end.toISOString(), "2026-12-20T18:30:00.000Z");
  assert.equal(week.label, "14–20 Dec 2026");
});

test("public names are a first name and last initial, never more", () => {
  assert.equal(leaderboard.publicName("Riya Sharma"), "Riya S.");
  assert.equal(leaderboard.publicName("  aman  kumar  verma "), "aman V.");
  assert.equal(leaderboard.publicName("Neha"), "Neha");
  assert.equal(leaderboard.publicName("riya.runs@example.com"), "riya C.");
  assert.ok(!leaderboard.publicName("riya.runs@example.com").includes("@"));
  assert.equal(leaderboard.publicName(""), "Member");
  assert.equal(leaderboard.publicName("Élodie Østergaard"), "Élodie Ø.");
});

test("India months run from the 1st 00:00 IST", () => {
  const month = leaderboard.indiaMonth(new Date("2026-11-30T19:00:00Z")); // already 1 Dec in India
  assert.equal(month.key, "2026-12");
  assert.equal(month.start.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(month.end.toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(month.label, "December 2026");
});

test("the monthly boards list only opted-in members by first name and initial, and rank clubs", async () => {
  const payload = (communityName: string) => JSON.stringify({ communityName, venueName: "Venue", startTime: "06:00 AM", endTime: "07:00 AM", category: "running", description: "Run", price: "FREE" });
  rows.set("events", [
    { $id: "e1", slug: "e1", title: "Run", status: "published", communitySlug: "runners", activityId: "running", startsAt: "2026-11-03T00:30:00.000Z", endsAt: "2026-11-03T01:30:00.000Z", date: "2026-11-03", payload: payload("Runners") },
    { $id: "e2", slug: "e2", title: "Ride", status: "published", communitySlug: "riders", activityId: "cycling", startsAt: "2026-11-04T00:30:00.000Z", endsAt: "2026-11-04T01:30:00.000Z", date: "2026-11-04", payload: payload("Riders") },
  ]);
  rows.set("communities", [
    { $id: "c1", slug: "runners", status: "published", payload: JSON.stringify({ name: "Runners", category: "running" }) },
    { $id: "c2", slug: "riders", status: "published", payload: JSON.stringify({ name: "Riders", category: "cycling" }) },
  ]);
  rows.set("profiles", [{ $id: "riya", displayName: "Riya Sharma", username: "riya.runs", visibility: "public" }]);
  const p = (id: string, userId: string, eventId: string, occurredAt: string, status = "verified") => ({ $id: id, userId, eventId, occurredAt, status });
  rows.set("participations", [
    p("1", "riya", "e1", "2026-11-03T01:00:00.000Z"), p("2", "riya", "e2", "2026-11-04T01:00:00.000Z"),
    p("3", "hidden", "e1", "2026-11-03T01:00:00.000Z"), p("4", "hidden", "e2", "2026-11-04T01:00:00.000Z"), p("5", "hidden", "x", "2026-11-05T01:00:00.000Z"),
    p("6", "vik", "e2", "2026-11-04T02:00:00.000Z"),
    p("7", "vik", "e1", "2026-10-28T01:00:00.000Z"), // last month
    p("8", "vik", "e1", "2026-11-03T02:00:00.000Z", "self_reported"),
    p("9", "gone", "e1", "2026-11-03T03:00:00.000Z"),
  ]);
  accounts.set("riya", { name: "Riya Sharma", prefs: { showLeaderboard: true, showGoing: false } });
  accounts.set("hidden", { name: "Hidden Person", prefs: { showLeaderboard: false } });
  accounts.set("vik", { name: "Vikram Singh Rathore", prefs: { showLeaderboard: true } });
  accounts.set("off", { name: "Suspended Member", prefs: { showLeaderboard: true }, status: false });

  const board = await leaderboard.getMonthlyLeaderboard(10, new Date("2026-11-20T06:00:00Z"));
  assert.equal(board.month, "November 2026");
  assert.deepEqual(board.members, [{ rank: 1, name: "Riya S.", count: 2 }, { rank: 2, name: "Vikram R.", count: 1 }], "no username, no hidden member, no rank gap");
  assert.ok(!JSON.stringify(board).includes("riya.runs") && !JSON.stringify(board).includes("hidden"));
  assert.deepEqual(board.clubs, [{ rank: 1, slug: "runners", name: "Runners", count: 3 }, { rank: 2, slug: "riders", name: "Riders", count: 3 }], "a tie goes to the club that got there first; unknown events count for no club");

  const club = await leaderboard.getClubTopMembers("runners", 5, new Date("2026-11-20T06:00:00Z"));
  assert.deepEqual(club.members, [{ rank: 1, name: "Riya S.", count: 1 }]);

  // Opting out applies on this instance as soon as the member saves it.
  accounts.set("riya", { name: "Riya Sharma", prefs: { showLeaderboard: false } });
  leaderboard.forgetLeaderboardMember("riya");
  assert.deepEqual((await leaderboard.getMonthlyLeaderboard(10, new Date("2026-11-20T06:00:00Z"))).members.map(item => item.name), ["Vikram R."]);
});
