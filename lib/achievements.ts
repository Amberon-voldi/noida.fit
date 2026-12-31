import "server-only";

import type { Community } from "@/types/community";
import type { Event } from "@/types/event";
import type { CheckIn, Participation } from "@/types/platform";
import { eventTimestamp } from "@/components/discovery/filter";
import { getCommunities, getEvents } from "@/lib/data";
import { getAccountParticipation, type AccountParticipation } from "@/lib/participation";

/**
 * Badges, week streaks and the streak nudge. Everything here is a pure function of records already
 * loaded for the member, except getAchievements (the server loader). Badges count only
 * organizer-verified participations: RSVPs, saves and self-reported records never earn one.
 */

const IST_OFFSET = 330 * 60_000;
const WEEK = 7 * 24 * 60 * 60_000;

export interface BadgeDefinition {
  id: string;
  name: string;
  emoji: string;
  /** One line on how to earn it, shown on locked badges. */
  howTo: string;
  target: number;
}

export interface BadgeStatus extends BadgeDefinition {
  earned: boolean;
  /** When the check-in that earned it happened (ISO). */
  earnedAt?: string;
  /** Progress towards the target, capped at the target. */
  progress: number;
}

/** A browser-safe earned badge, for public pages: no progress or locked badges. */
export interface EarnedBadge { id: string; name: string; emoji: string; earnedAt: string }

export const BADGES: readonly BadgeDefinition[] = [
  { id: "first-check-in", name: "First Check-in", emoji: "👟", howTo: "Get checked in at your first event.", target: 1 },
  { id: "events-5", name: "5 Events", emoji: "🖐️", howTo: "Get checked in at 5 events.", target: 5 },
  { id: "events-10", name: "10 Events", emoji: "🔟", howTo: "Get checked in at 10 events.", target: 10 },
  { id: "events-25", name: "25 Events", emoji: "🏅", howTo: "Get checked in at 25 events.", target: 25 },
  { id: "early-bird", name: "Early Bird", emoji: "🌅", howTo: "Check in at an event that starts before 7 AM.", target: 1 },
  { id: "night-owl", name: "Night Owl", emoji: "🦉", howTo: "Check in at an event that starts at 6 PM or later.", target: 1 },
  { id: "laser-legend", name: "Laser Legend", emoji: "🔫", howTo: "Check in at a laser tag event.", target: 1 },
  { id: "club-hopper", name: "Club Hopper", emoji: "🧭", howTo: "Check in with 3 different clubs.", target: 3 },
  { id: "explorer", name: "Explorer", emoji: "🗺️", howTo: "Check in at 3 different activities.", target: 3 },
  { id: "streak-2", name: "Streak Starter", emoji: "✨", howTo: "Check in two weeks in a row.", target: 2 },
  { id: "streak-4", name: "On Fire", emoji: "🔥", howTo: "Keep a 4-week streak going.", target: 4 },
  { id: "streak-8", name: "Unstoppable", emoji: "⚡", howTo: "Keep an 8-week streak going.", target: 8 },
] as const;

/** Monday 00:00 India time of the week containing `timestamp`, as a UTC instant (ms). */
export function indiaWeekStart(timestamp: number): number {
  const local = new Date(timestamp + IST_OFFSET);
  local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
  local.setUTCHours(0, 0, 0, 0);
  return local.getTime() - IST_OFFSET;
}

/** The hour (0–23) an event starts in India time, from its start instant or else its "05:45 AM" label. */
export function indiaStartHour(event: Pick<Event, "startsAt" | "startTime">): number | null {
  const start = Date.parse(event.startsAt ?? "");
  if (Number.isFinite(start)) return new Date(start + IST_OFFSET).getUTCHours();
  const match = /^\s*(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?\s*[Mm]/.exec(event.startTime ?? "");
  if (!match) return null;
  const hour = Number(match[1]) % 12;
  return match[3].toLowerCase() === "p" ? hour + 12 : hour;
}

const tagKey = (tag: string) => tag.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

interface Attendance { occurredAt: string; time: number; eventId?: string; activityId?: string; event?: Event }

/** Verified, already-happened records, one per event, oldest first, joined with their events. */
export function verifiedAttendance(participations: Participation[], events: Event[], now = new Date()): Attendance[] {
  const eventsById = new Map(events.map(event => [event.id, event]));
  const byKey = new Map<string, Attendance>();
  for (const item of participations) {
    const time = Date.parse(item.occurredAt);
    if (item.status !== "verified" || !Number.isFinite(time) || time > now.getTime()) continue;
    const key = item.eventId ? `event:${item.eventId}` : `record:${item.id}`;
    const existing = byKey.get(key);
    if (existing && existing.time <= time) continue;
    const event = item.eventId ? eventsById.get(item.eventId) : undefined;
    byKey.set(key, { occurredAt: item.occurredAt, time, eventId: item.eventId, activityId: item.activityId || event?.activityId || event?.category, event });
  }
  return [...byKey.values()].sort((a, b) => a.time - b.time);
}

/** The longest run of consecutive India weeks with attendance, and when each run length was first reached. */
function weekRuns(records: Attendance[]): { best: number; reachedAt: Map<number, string> } {
  const firstInWeek = new Map<number, string>();
  for (const record of records) {
    const week = indiaWeekStart(record.time);
    if (!firstInWeek.has(week)) firstInWeek.set(week, record.occurredAt);
  }
  const weeks = [...firstInWeek.keys()].sort((a, b) => a - b);
  const reachedAt = new Map<number, string>();
  let run = 0;
  let best = 0;
  let previous = Number.NaN;
  for (const week of weeks) {
    // A daylight-saving-free zone: consecutive India weeks are exactly 7 days apart.
    run = week - previous === WEEK ? run + 1 : 1;
    previous = week;
    best = Math.max(best, run);
    if (!reachedAt.has(run)) reachedAt.set(run, firstInWeek.get(week)!);
  }
  return { best, reachedAt };
}

/** The date the nth distinct value (club, activity) first appeared, and how many distinct values there are. */
function distinctProgress(records: Attendance[], key: (record: Attendance) => string | undefined, target: number) {
  const seen = new Set<string>();
  let earnedAt: string | undefined;
  for (const record of records) {
    const value = key(record);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    if (seen.size === target) earnedAt = record.occurredAt;
  }
  return { count: seen.size, earnedAt };
}

function firstMatch(records: Attendance[], test: (record: Attendance) => boolean) {
  return records.find(test)?.occurredAt;
}

/** Every badge, earned or locked, from the member's verified participations joined with events. */
export function computeBadges(participations: Participation[], events: Event[], now = new Date()): BadgeStatus[] {
  const records = verifiedAttendance(participations, events, now);
  const runs = weekRuns(records);
  const clubs = distinctProgress(records, record => record.event?.communitySlug || undefined, 3);
  const activities = distinctProgress(records, record => record.activityId || undefined, 3);
  const hour = (record: Attendance) => record.event ? indiaStartHour(record.event) : null;
  const early = firstMatch(records, record => { const value = hour(record); return value !== null && value < 7; });
  const late = firstMatch(records, record => { const value = hour(record); return value !== null && value >= 18; });
  const laser = firstMatch(records, record => (record.event?.tags ?? []).some(tag => tagKey(tag) === "laser-tag"));

  const result = (definition: BadgeDefinition, count: number, earnedAt: string | undefined): BadgeStatus => ({
    ...definition, earned: Boolean(earnedAt), ...(earnedAt ? { earnedAt } : {}), progress: Math.min(count, definition.target),
  });
  const nth = (n: number) => records[n - 1]?.occurredAt;
  const status: Record<string, (definition: BadgeDefinition) => BadgeStatus> = {
    "first-check-in": d => result(d, records.length, nth(1)),
    "events-5": d => result(d, records.length, nth(5)),
    "events-10": d => result(d, records.length, nth(10)),
    "events-25": d => result(d, records.length, nth(25)),
    "early-bird": d => result(d, early ? 1 : 0, early),
    "night-owl": d => result(d, late ? 1 : 0, late),
    "laser-legend": d => result(d, laser ? 1 : 0, laser),
    "club-hopper": d => result(d, clubs.count, clubs.earnedAt),
    explorer: d => result(d, activities.count, activities.earnedAt),
    "streak-2": d => result(d, runs.best, runs.reachedAt.get(2)),
    "streak-4": d => result(d, runs.best, runs.reachedAt.get(4)),
    "streak-8": d => result(d, runs.best, runs.reachedAt.get(8)),
  };
  return BADGES.map(definition => status[definition.id](definition));
}

export function earnedBadges(badges: BadgeStatus[]): EarnedBadge[] {
  return badges.filter(badge => badge.earned && badge.earnedAt)
    .map(({ id, name, emoji, earnedAt }) => ({ id, name, emoji, earnedAt: earnedAt! }));
}

/**
 * The member's current week streak and whether this India week already has a check-in. Same rule as the
 * passport total (lib/appwrite/profiles.ts): last week's streak stays alive while this week is in progress.
 */
export function streakState(dates: string[], now = new Date()): { streakWeeks: number; checkedInThisWeek: boolean } {
  const weeks = new Set(dates.map(Date.parse).filter(time => Number.isFinite(time) && time <= now.getTime()).map(indiaWeekStart));
  const current = indiaWeekStart(now.getTime());
  const checkedInThisWeek = weeks.has(current);
  let cursor = checkedInThisWeek ? current : current - WEEK;
  let streakWeeks = 0;
  while (weeks.has(cursor)) { streakWeeks += 1; cursor -= WEEK; }
  return { streakWeeks, checkedInThisWeek };
}

/** Attendance dates as the passport counts them: verified participations plus trusted check-ins. */
export function attendanceDates(data: Pick<AccountParticipation, "participations" | "checkins">): string[] {
  return [
    ...data.participations.filter(item => item.status === "verified").map(item => item.occurredAt),
    ...data.checkins.map((item: CheckIn) => item.timestamp),
  ];
}

export interface NudgeEvent { id: string; slug: string; title: string; startTime: string; startsAt: string; communityName: string; going: boolean; club: boolean }

export interface StreakNudge {
  /** "keep": a streak to protect this week. "start": no streak yet. "safe": this week already counts. */
  kind: "keep" | "start" | "safe";
  streakWeeks: number;
  /** End of this India week (Sunday 23:59:59.999), when a "keep" streak lapses. */
  weekEndsAt: string;
  events: NudgeEvent[];
}

/**
 * Up to `limit` upcoming published events to suggest: ones the member is already going to first, then
 * their clubs' (followed or attended), then the rest, soonest first within each. Demo listings never count.
 * A streak to keep only looks at this week while this week has options; a new streak, the next two weeks.
 */
export function pickNudgeEvents(
  events: Event[],
  options: { now?: Date; clubSlugs?: Iterable<string>; goingIds?: Iterable<string>; before?: number; limit?: number } = {},
): NudgeEvent[] {
  const now = (options.now ?? new Date()).getTime();
  const clubs = new Set(options.clubSlugs ?? []);
  const going = new Set(options.goingIds ?? []);
  const upcoming = events
    .filter(event => (event.status ?? "published") === "published" && !event.demo && !event.rental)
    .map(event => ({ event, start: eventTimestamp(event) }))
    .filter(({ start }) => Number.isFinite(start) && start > now);
  const inWindow = options.before === undefined ? upcoming : upcoming.filter(({ start }) => start <= options.before!);
  const pool = inWindow.length ? inWindow : upcoming;
  const rank = (event: Event) => going.has(event.id) ? 0 : clubs.has(event.communitySlug) ? 1 : 2;
  return pool
    .sort((a, b) => rank(a.event) - rank(b.event) || a.start - b.start || a.event.id.localeCompare(b.event.id))
    .slice(0, options.limit ?? 2)
    .map(({ event, start }) => ({
      id: event.id, slug: event.slug, title: event.title, startTime: event.startTime, startsAt: new Date(start).toISOString(),
      communityName: event.communityName, going: going.has(event.id), club: clubs.has(event.communitySlug),
    }));
}

export function streakNudge(input: {
  dates: string[]; upcoming: Event[]; clubSlugs?: Iterable<string>; goingIds?: Iterable<string>; now?: Date;
}): StreakNudge {
  const now = input.now ?? new Date();
  const { streakWeeks, checkedInThisWeek } = streakState(input.dates, now);
  const weekEnds = indiaWeekStart(now.getTime()) + WEEK - 1;
  const weekEndsAt = new Date(weekEnds).toISOString();
  if (streakWeeks > 0 && checkedInThisWeek) return { kind: "safe", streakWeeks, weekEndsAt, events: [] };
  const kind = streakWeeks > 0 ? "keep" : "start";
  const before = kind === "keep" ? weekEnds : now.getTime() + 2 * WEEK;
  return { kind, streakWeeks, weekEndsAt, events: pickNudgeEvents(input.upcoming, { now, clubSlugs: input.clubSlugs, goingIds: input.goingIds, before }) };
}

export interface Achievements { badges: BadgeStatus[]; nudge: StreakNudge }

/**
 * Server loader: the signed-in member's badges and streak nudge. Pass records the page already loaded to
 * avoid reading them twice. Callers must have authenticated `userId` (or checked public visibility).
 */
export async function getAchievements(
  userId: string,
  loaded: { participation?: AccountParticipation; events?: Event[]; upcoming?: Event[]; communities?: Community[] } = {},
): Promise<Achievements> {
  const [participation, events, communities] = await Promise.all([
    loaded.participation ?? getAccountParticipation(userId),
    loaded.events ?? getEvents(),
    loaded.communities ?? getCommunities(),
  ]);
  const now = new Date();
  const eventsById = new Map(events.map(event => [event.id, event]));
  const communitiesById = new Map(communities.map(community => [community.id, community.slug]));
  // "Their clubs": the ones they follow, and the ones they have been checked in with.
  const clubSlugs = [
    ...participation.memberships.filter(item => item.status === "active").map(item => communitiesById.get(item.communityId)),
    ...participation.participations.filter(item => item.status === "verified" && item.eventId).map(item => eventsById.get(item.eventId!)?.communitySlug),
  ].filter((slug): slug is string => Boolean(slug));
  return {
    badges: computeBadges(participation.participations, events, now),
    nudge: streakNudge({
      dates: attendanceDates(participation),
      upcoming: loaded.upcoming ?? events,
      clubSlugs,
      goingIds: participation.rsvps.filter(rsvp => rsvp.status === "confirmed").map(rsvp => rsvp.eventId),
      now,
    }),
  };
}
