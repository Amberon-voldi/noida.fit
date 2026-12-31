import "server-only";

import { getDirectory, getUpcomingEvents } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { DAY, validation } from "@/lib/community/api";
import { requireFeature } from "@/lib/community/config";
import type { Community } from "@/types/community";
import type { Event } from "@/types/event";
import type { Place } from "@/types/place";

export interface MapResponse {
  places: Place[];
  events: Event[];
  clubs: Pick<Community, "slug" | "name" | "crestUrl" | "primaryVenueSlug">[];
}

const MAX_SPAN_DEG = 2;
const MAX_WINDOW_MS = 92 * DAY;

/** `bounds=south,west,north,east`, at most 2° a side (the NCR fits comfortably). */
export function parseBounds(value: string | null): { south: number; west: number; north: number; east: number } {
  const parts = (value ?? "").split(",").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isFinite(part))) throw validation({ bounds: "Use south,west,north,east" });
  const [south, west, north, east] = parts;
  if (south < -90 || north > 90 || west < -180 || east > 180 || south >= north || west >= east) throw validation({ bounds: "Not a valid box" });
  if (north - south > MAX_SPAN_DEG || east - west > MAX_SPAN_DEG) throw validation({ bounds: "Zoom in a little" });
  return { south, west, north, east };
}

/**
 * GET /api/app/map: places, upcoming published sessions and clubs inside a box (docs § 7). Only directory data,
 * never members' routes. Off unless COMMUNITY_MAP_ENABLED=true.
 */
export async function mapView(params: URLSearchParams, now = Date.now()): Promise<MapResponse> {
  requireFeature("map");
  const box = parseBounds(params.get("bounds"));
  const from = params.get("from") ? Date.parse(params.get("from")!) : now;
  const to = params.get("to") ? Date.parse(params.get("to")!) : from + 30 * DAY;
  if (!Number.isFinite(from)) throw validation({ from: "Use an ISO date" });
  if (!Number.isFinite(to) || to < from) throw validation({ to: "Use an ISO date after from" });
  if (to - from > MAX_WINDOW_MS) throw new HttpError(400, "VALIDATION", "At most 3 months at a time.", undefined, { fields: { to: "At most 3 months after from" } });
  const category = params.get("category")?.trim() || null;
  const inside = (point?: { lat: number; lng: number }) => Boolean(point) && point!.lat >= box.south && point!.lat <= box.north && point!.lng >= box.west && point!.lng <= box.east;

  const [directory, upcoming] = await Promise.all([getDirectory(), getUpcomingEvents()]);
  const placeBySlug = new Map(directory.places.map(place => [place.slug, place]));
  const places = directory.places.filter(place => inside(place.coordinates) && (!category || place.category === category));
  const events = upcoming.filter(event => {
    if (event.rental) return false;
    const starts = Date.parse(event.startsAt ?? `${event.date}T00:00:00+05:30`);
    if (!(starts >= from - DAY && starts <= to) || (category && event.category !== category)) return false;
    return inside(event.meetingPoint ?? placeBySlug.get(event.venueSlug)?.coordinates);
  });
  const clubs = directory.communities
    .filter(club => club.primaryVenueSlug && inside(placeBySlug.get(club.primaryVenueSlug)?.coordinates) && (!category || club.category === category))
    .map(club => ({ slug: club.slug, name: club.name, ...(club.crestUrl ? { crestUrl: club.crestUrl } : {}), primaryVenueSlug: club.primaryVenueSlug }));
  return { places, events, clubs };
}
