import "server-only";

import { z } from "@/lib/zod";
import { auth, type AuthUser } from "@/lib/auth";
import { assertSameOrigin, HttpError, jsonError, readJson } from "@/lib/http";

/** Who is asking: a signed-in member (app bearer or website cookie), or null. */
export type Viewer = Pick<AuthUser, "id" | "labels"> & { emailVerified?: boolean };

export async function optionalViewer(): Promise<Viewer | null> {
  const session = await auth();
  return session ? session.user : null;
}

export async function requireMember(): Promise<Viewer> {
  const viewer = await optionalViewer();
  if (!viewer) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to continue");
  return viewer;
}

/** A member making a change: signed in, and from the app (bearer) or the site itself. */
export async function requireMemberMutation(request: Request): Promise<Viewer> {
  const viewer = await requireMember();
  assertSameOrigin(request);
  return viewer;
}

export const isAdmin = (viewer: Pick<Viewer, "labels"> | null | undefined) => viewer?.labels?.includes("admin") === true;

/** Zod issues as `{ code: "VALIDATION", details: { fields: { path: message } } }`. */
export function validationError(error: z.ZodError): HttpError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join(".") || "body";
    fields[path] ??= issue.message;
  }
  return new HttpError(400, "VALIDATION", "Check the highlighted fields and try again.", undefined, { fields });
}

export function validation(fields: Record<string, string>, message = "Check the highlighted fields and try again."): HttpError {
  return new HttpError(400, "VALIDATION", message, undefined, { fields });
}

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

/** The JSON body, validated. An oversized body is 413 PAYLOAD_TOO_LARGE; an empty one (e.g. on DELETE) reads as {}. */
export async function readInput<T>(request: Request, schema: z.ZodType<T>, maxBytes = 8192, { optional = false } = {}): Promise<T> {
  if (optional && (!request.body || request.headers.get("content-length") === "0" || !request.headers.get("content-type"))) {
    return parseInput(schema, {});
  }
  let raw: unknown;
  try {
    raw = await readJson(request, z.unknown(), maxBytes);
  } catch (error) {
    if (error instanceof HttpError && error.code === "BODY_TOO_LARGE") throw new HttpError(413, "PAYLOAD_TOO_LARGE", "That’s too much to send at once.");
    if (error instanceof HttpError && error.code === "INVALID_JSON" && optional) raw = {};
    else throw error;
  }
  return parseInput(schema, raw);
}

// ---- Rate limits (process-local sliding windows, like lib/http.ts; put a shared limiter at the edge for several instances) ----

const windows = new Map<string, number[]>();

export function rateLimit(bucket: string, key: string, max: number, windowMs: number, now = Date.now()): void {
  const id = `${bucket}:${key}`;
  const recent = (windows.get(id) ?? []).filter(time => now - time < windowMs);
  if (recent.length >= max) {
    const retryAfter = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
    throw new HttpError(429, "RATE_LIMITED", "You’re doing that a lot. Try again in a little while.", retryAfter, { retryAfter });
  }
  recent.push(now);
  windows.set(id, recent);
  if (windows.size > 20_000) {
    for (const [candidate, times] of windows) if (!times.some(time => now - time < 86_400_000)) windows.delete(candidate);
  }
}

/** Tests only. */
export function resetRateLimits(): void {
  windows.clear();
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// ---- Pagination: `?cursor=<opaque>&limit=<n>` (default 20, max 50), cursors expire after 24 h ----

export interface Page<T> { items: T[]; nextCursor: string | null }
interface CursorData { k: string; i: string; t: number }

export function pageParams(request: Request | URL, defaultLimit = 20, maxLimit = 50): { cursor: string | null; limit: number } {
  const url = request instanceof URL ? request : new URL(request.url);
  const raw = Number(url.searchParams.get("limit") ?? defaultLimit);
  const limit = Number.isFinite(raw) ? Math.min(maxLimit, Math.max(1, Math.floor(raw))) : defaultLimit;
  return { cursor: url.searchParams.get("cursor") || null, limit };
}

export function encodeCursor(key: string, id: string, issuedAt = Date.now()): string {
  return Buffer.from(JSON.stringify({ k: key, i: id, t: issuedAt } satisfies CursorData)).toString("base64url");
}

export function decodeCursor(cursor: string, now = Date.now()): { key: string; id: string } {
  let data: CursorData;
  try {
    data = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof data?.k !== "string" || typeof data.i !== "string" || typeof data.t !== "number") throw new Error("shape");
  } catch {
    throw validation({ cursor: "Invalid cursor" }, "That list moved on. Pull to refresh.");
  }
  if (now - data.t > DAY || data.t > now + 5 * MINUTE) throw new HttpError(400, "CURSOR_EXPIRED", "That list moved on. Pull to refresh.");
  return { key: data.k, id: data.i };
}

const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/**
 * Keyset pagination over items already sorted by (key, id) in `order`. The cursor names the last item served, so
 * new items arriving at the top never shift what comes next.
 */
export function paginate<T>(sorted: T[], keyOf: (item: T) => string, idOf: (item: T) => string, cursor: string | null, limit: number, order: "asc" | "desc" = "desc"): { items: T[]; nextCursor: string | null } {
  let start = 0;
  if (cursor) {
    const after = decodeCursor(cursor);
    const beyond = (item: T) => {
      const key = keyOf(item), id = idOf(item);
      const compare = key === after.key ? cmp(id, after.id) : cmp(key, after.key);
      return order === "desc" ? compare < 0 : compare > 0;
    };
    start = sorted.findIndex(beyond);
    if (start < 0) start = sorted.length;
  }
  const items = sorted.slice(start, start + limit);
  const last = items[items.length - 1];
  return { items, nextCursor: start + limit < sorted.length && last ? encodeCursor(keyOf(last), idOf(last)) : null };
}

export function sortBy<T>(items: T[], keyOf: (item: T) => string, idOf: (item: T) => string, order: "asc" | "desc" = "desc"): T[] {
  const sign = order === "desc" ? -1 : 1;
  return [...items].sort((a, b) => sign * (cmp(keyOf(a), keyOf(b)) || cmp(idOf(a), idOf(b))));
}

/** Runs a route body; every failure becomes the shared `{ error, code, details? }` shape. */
export async function handle(run: () => Promise<Response>, fallback = "That didn’t work. Try again."): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof z.ZodError) return jsonError(validationError(error));
    return jsonError(error, fallback);
  }
}
