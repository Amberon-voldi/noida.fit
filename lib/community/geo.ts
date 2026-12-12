/** Route geometry for recorded activities: the wire format, the server's recompute, and privacy trimming. */

export type Sport = "run" | "ride" | "walk";
export const SPORTS: readonly Sport[] = ["run", "ride", "walk"];
/** m/s, as the app's recorder (src/lib/activities.ts SPORTS): a step faster than 1.5x this is a bad fix. */
export const MAX_SPEED: Record<Sport, number> = { run: 8, ride: 25, walk: 4 };
const MIN_STEP = 3;
const MAX_GAP_MS = 30_000;

export interface LatLng { lat: number; lng: number }
export interface RoutePoint extends LatLng { t: number; alt: number | null }
export interface EncodedRoute { polyline: string; times: number[]; alts?: (number | null)[] }
export interface Bounds { south: number; west: number; north: number; east: number }

// ---- Google encoded polyline, precision 5 ----

export function decodePolyline(polyline: string): LatLng[] | null {
  const points: LatLng[] = [];
  let index = 0, lat = 0, lng = 0;
  const next = (): number | null => {
    let result = 0, shift = 0, byte: number;
    do {
      if (index >= polyline.length) return null;
      byte = polyline.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (shift > 30) return null;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < polyline.length) {
    const dLat = next();
    const dLng = next();
    if (dLat === null || dLng === null) return null;
    lat += dLat; lng += dLng;
    const point = { lat: lat / 1e5, lng: lng / 1e5 };
    if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return null;
    points.push(point);
  }
  return points;
}

export function encodePolyline(points: LatLng[]): string {
  let out = "", lastLat = 0, lastLng = 0;
  const put = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    out += String.fromCharCode(v + 63);
  };
  for (const point of points) {
    const lat = Math.round(point.lat * 1e5), lng = Math.round(point.lng * 1e5);
    put(lat - lastLat); put(lng - lastLng);
    lastLat = lat; lastLng = lng;
  }
  return out;
}

/** Metres between two points (haversine), as the app computes them. */
export function metresBetween(a: LatLng, b: LatLng): number {
  const R = 6_371_000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The route's points with absolute times (ms), or null when the arrays don't line up (400 ROUTE_INVALID). */
export function routePoints(route: EncodedRoute, startedAt: number): RoutePoint[] | null {
  const decoded = decodePolyline(route.polyline);
  if (!decoded || decoded.length !== route.times.length) return null;
  if (route.alts && route.alts.length !== decoded.length) return null;
  for (let i = 1; i < route.times.length; i++) if (route.times[i] < route.times[i - 1]) return null;
  return decoded.map((point, i) => ({ ...point, t: startedAt + route.times[i] * 1000, alt: route.alts?.[i] ?? null }));
}

export function encodeRoute(points: RoutePoint[], startedAt: number): EncodedRoute {
  const withAlt = points.some(point => point.alt !== null);
  return {
    polyline: encodePolyline(points),
    times: points.map(point => Math.max(0, Math.round((point.t - startedAt) / 1000))),
    ...(withAlt ? { alts: points.map(point => point.alt === null ? null : Math.round(point.alt * 10) / 10) } : {}),
  };
}

export interface RouteStats { distanceM: number; movingMs: number; elevationGainM: number; tooFast: number; steps: number }

/** The recorder's filters, re-run on the server: bad fixes (too fast for the sport) and tiny steps don't count. */
export function recompute(points: RoutePoint[], sport: Sport): RouteStats {
  let distanceM = 0, movingMs = 0, elevationGainM = 0, tooFast = 0, last: RoutePoint | undefined;
  for (const point of points) {
    if (last) {
      const step = metresBetween(last, point), dt = point.t - last.t;
      if (step / Math.max(dt / 1000, 0.5) > MAX_SPEED[sport] * 1.5) { tooFast++; continue; }
      if (step < MIN_STEP) continue;
      distanceM += step;
      if (dt < MAX_GAP_MS) movingMs += dt;
      if (point.alt !== null && last.alt !== null && point.alt - last.alt > 1) elevationGainM += point.alt - last.alt;
    }
    last = point;
  }
  return { distanceM: Math.round(distanceM), movingMs, elevationGainM: Math.round(elevationGainM), tooFast, steps: Math.max(0, points.length - 1) };
}

export interface Zone extends LatLng { radiusM: number }

/**
 * What a viewer other than the owner gets: every point inside a privacy zone (cut `extraM` beyond its edge, fixed
 * per activity, so overlaying routes can't trace the circle) and the first and last 200 m of the route, zones or not.
 */
export function trimRoute(points: RoutePoint[], zones: Zone[], extraM: number, endsM = 200): RoutePoint[] {
  if (points.length < 2) return [];
  const along: number[] = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + metresBetween(points[i - 1], points[i]));
  const total = along[along.length - 1];
  return points.filter((point, i) => along[i] > endsM && along[i] < total - endsM
    && !zones.some(zone => metresBetween(zone, point) <= zone.radiusM + extraM));
}

export function boundsOf(points: LatLng[]): Bounds | undefined {
  if (!points.length) return undefined;
  const lats = points.map(point => point.lat), lngs = points.map(point => point.lng);
  return { south: Math.min(...lats), west: Math.min(...lngs), north: Math.max(...lats), east: Math.max(...lngs) };
}

/** Time at each whole kilometre; the last, partial km is left out (as the app's splits()). */
export function splitsOf(points: RoutePoint[]): { km: number; ms: number }[] {
  const out: { km: number; ms: number }[] = [];
  let distance = 0, lastT = points[0]?.t ?? 0;
  for (let i = 1; i < points.length; i++) {
    distance += metresBetween(points[i - 1], points[i]);
    if (distance >= (out.length + 1) * 1000) {
      out.push({ km: out.length + 1, ms: points[i].t - lastT });
      lastT = points[i].t;
    }
  }
  return out;
}

/** Every nth point and the last, at most `max`. */
export function thin<T>(points: T[], max = 100): T[] {
  if (points.length <= max) return points;
  const step = points.length / max;
  const out: T[] = [];
  for (let i = 0; i < max - 1; i++) out.push(points[Math.floor(i * step)]);
  out.push(points[points.length - 1]);
  return out;
}
