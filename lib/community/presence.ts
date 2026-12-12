import type { LatLng, RoutePoint, RouteStats, Sport } from "@/lib/community/geo";
import { metresBetween } from "@/lib/community/geo";

/**
 * "Recorded at the session": supporting evidence only. The organizer's check-in is attendance; presence never
 * creates a check-in or counts toward streaks, badges, leaderboards or challenges (docs § 1, Presence).
 */
export type Presence = "supported" | "not_matched" | "no_route" | "ineligible";

export const DEFAULT_GEOFENCE_M = 150;
export const MAX_GEOFENCE_M = 500;
const MINUTE = 60_000;

export interface PresenceEvent {
  startsAt: string;
  endsAt?: string;
  openEnded?: boolean;
  /** The event's meeting point, else the venue's coordinates. */
  centre?: LatLng;
  /** The venue's geofence (default 150 m, at most 500 m). */
  radiusM?: number;
}

export interface PresenceInput {
  sport: Sport;
  linked: boolean;
  mocked: boolean;
  /** The untrimmed route, or null when there is none. */
  points: RoutePoint[] | null;
  stats: Pick<RouteStats, "tooFast" | "steps"> | null;
  activity: { startedAt: number; endedAt: number };
}

export function geofenceRadius(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(MAX_GEOFENCE_M, value) : DEFAULT_GEOFENCE_M;
}

export function computePresence(input: PresenceInput, event: PresenceEvent | null): Presence {
  if (!input.linked || !event || input.mocked) return "ineligible";
  if (!input.points) return "no_route";
  // P0: enough route, and few fixes dropped as too fast.
  const { tooFast = 0, steps = 0 } = input.stats ?? {};
  if (input.points.length < 20 || (steps > 0 && tooFast / steps >= 0.05)) return "ineligible";
  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt ?? event.startsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || !event.centre) return "not_matched";
  const windowStart = start - 30 * MINUTE, windowEnd = end + 30 * MINUTE;
  // P1: overlap with the window.
  const overlap = Math.max(0, Math.min(input.activity.endedAt, windowEnd) - Math.max(input.activity.startedAt, windowStart));
  const needed = event.openEnded ? 30 * MINUTE : 0.5 * Math.max(0, end - start);
  if (overlap < needed || overlap <= 0) return "not_matched";
  const radius = geofenceRadius(event.radiusM);
  const inWindow = input.points.filter(point => point.t >= windowStart && point.t <= windowEnd);
  const near = (point: RoutePoint) => metresBetween(event.centre!, point) <= radius;
  // P2: at least 10 minutes at the venue, counting time between consecutive in-radius fixes (gaps over 2 min left out).
  let atVenue = 0;
  for (let i = 1; i < inWindow.length; i++) {
    const dt = inWindow[i].t - inWindow[i - 1].t;
    if (near(inWindow[i]) && near(inWindow[i - 1]) && dt <= 2 * MINUTE) atVenue += dt;
  }
  if (atVenue >= 10 * MINUTE) return "supported";
  // P3: a run or ride that leaves the venue: starts there around the start time and comes back.
  if (input.sport === "run" || input.sport === "ride") {
    const first = inWindow.findIndex(near);
    if (first >= 0 && inWindow[first].t >= start - 30 * MINUTE && inWindow[first].t <= start + 15 * MINUTE) {
      const left = inWindow.findIndex((point, i) => i > first && !near(point));
      if (left > 0 && inWindow.some((point, i) => i > left && near(point))) return "supported";
    }
  }
  return "not_matched";
}
