import "server-only";

import { createHash } from "node:crypto";

/**
 * Who a session secret belongs to, remembered for a minute on this server instance, so a signed-in request doesn't
 * spend a round trip to Appwrite (account.get) only to learn who is asking. Secrets are kept only as hashes.
 *
 * Anything that changes the account or ends the session here forgets it at once (forgetSession / forgetUser). What
 * this instance can't see (signing out on another device, an admin change made on another instance) takes effect
 * within SESSION_TTL_MS.
 */
export const SESSION_TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;

interface Entry<U> { user: U; userId: string; expires: number }
const entries = new Map<string, Entry<unknown>>();

const keyOf = (secret: string) => createHash("sha256").update(secret).digest("base64url");

export function rememberedUser<U>(secret: string, now = Date.now()): U | undefined {
  const key = keyOf(secret);
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (entry.expires <= now) { entries.delete(key); return undefined; }
  return entry.user as U;
}

export function rememberUser<U extends { $id: string }>(secret: string, user: U, now = Date.now()): void {
  if (entries.size >= MAX_ENTRIES) {
    for (const [key, entry] of entries) if (entry.expires <= now) entries.delete(key);
    // Still full: drop the oldest (Map keeps insertion order).
    while (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
  }
  entries.set(keyOf(secret), { user, userId: user.$id, expires: now + SESSION_TTL_MS });
}

/** This session ended or its account changed: the next request asks Appwrite again. */
export function forgetSession(secret: string | null | undefined): void {
  if (secret) entries.delete(keyOf(secret));
}

/** Every remembered session of this account (status, labels, prefs or verification changed). */
export function forgetUser(userId: string): void {
  for (const [key, entry] of entries) if (entry.userId === userId) entries.delete(key);
}
