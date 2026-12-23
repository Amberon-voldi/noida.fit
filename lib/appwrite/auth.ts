import "server-only";

import { ID, Query } from "node-appwrite";
import { randomUUID } from "node:crypto";
import { traceAppwriteOperation } from "@/lib/appwrite/errors";
import { APPWRITE_SESSION_COOKIE } from "@/lib/appwrite/config";
import { getAdminServices, getGuestServices, getSessionServices } from "@/lib/appwrite/server";
import { forgetSession, forgetUser } from "@/lib/appwrite/session-cache";
import { assertUsernameAvailable, ensureProfileForUser } from "@/lib/appwrite/profiles";
import { normalizeIndianMobile } from "@/lib/phone";
import type { PublicDisplayPrefs } from "@/types/user";

export function sessionCookieOptions(expire: string) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(expire),
    priority: "high" as const,
  };
}

export function clearSessionCookieOptions() {
  return { ...sessionCookieOptions(new Date(0).toISOString()), maxAge: 0 };
}

async function openSession(email: string, password: string) {
  // Appwrite returns session.secret to API-key clients for SSR. The SDK and
  // API key never reach the browser; email/password are still authenticated.
  const session = await getAdminServices().account.createEmailPasswordSession({ email, password });
  if (!session.secret) throw new Error("Session could not be established");
  return session;
}

export async function createEmailSession(email: string, password: string) {
  const context = { traceId: randomUUID() };
  const session = await traceAppwriteOperation("auth.session.create", () => openSession(email, password), context);
  try {
    const user = await traceAppwriteOperation("auth.session.read", () => getSessionServices(session.secret).account.get(), context);
    await traceAppwriteOperation("auth.profile.ensure", () => ensureProfileForUser(user), context);
    return { session };
  } catch (error) {
    await deleteCurrentSession(session.secret).catch(() => undefined);
    throw error;
  }
}

/** Whether an account uses this email, so the auth form asks for its password or for signup details. */
export async function accountExists(email: string): Promise<boolean> {
  const { total } = await traceAppwriteOperation("auth.lookup", () => getAdminServices().users.list({ queries: [Query.equal("email", [email]), Query.limit(1)] }), { traceId: randomUUID() });
  return total > 0;
}

/** A signup that fails after creating an account is recoverable by login. */
export class SignupRecoveryError extends Error {
  constructor() {
    super("Your account was created, but setup was interrupted. Sign in with the same email and password to finish, then confirm your username in settings.");
    this.name = "SignupRecoveryError";
  }
}

/**
 * One account, its profile, .fit ID and session. Without a chosen username one is generated
 * from the name (or email). Steps that do not depend on each other run in parallel.
 */
export async function createAccountSession(name: string, email: string, password: string, username?: string) {
  // An explicit choice is preflighted so a taken handle never creates an auth account.
  // The unique database index still wins concurrent races.
  if (username) await assertUsernameAvailable(username);
  const { account, users } = getAdminServices();
  const created = await account.create({ userId: ID.unique(), email, password, name });
  // Record each consent separately so either can be audited or re-requested on its own.
  const acceptedAt = new Date().toISOString();
  const [prefs, profile, session] = await Promise.allSettled([
    users.updatePrefs({ userId: created.$id, prefs: { termsAcceptedAt: acceptedAt, privacyAcceptedAt: acceptedAt } }),
    ensureProfileForUser(created, { preferredUsername: username, displayName: name, email, fresh: true }),
    openSession(email, password),
  ]);
  if (prefs.status === "rejected" || profile.status === "rejected" || session.status === "rejected") {
    // Auth and database writes are not transactional. Preserve the new account:
    // a subsequent login repairs missing rows without resetting existing privacy.
    // Never delete a valid account because a dependent service was unavailable.
    throw new SignupRecoveryError();
  }
  return { session: session.value, username: profile.value.username };
}

export async function deleteCurrentSession(secret: string): Promise<void> {
  forgetSession(secret);
  try {
    await getSessionServices(secret).account.deleteSession({ sessionId: "current" });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    if (code !== 401 && code !== 404) throw error;
  }
}

/**
 * Emails an Appwrite recovery link (valid for 1 hour) that returns to `resetUrl`.
 * An unknown email is not an error: callers must answer identically either way.
 */
export async function requestPasswordRecovery(email: string, resetUrl: string): Promise<void> {
  try {
    await traceAppwriteOperation("auth.recovery.create", () => getAdminServices().account.createRecovery({ email, url: resetUrl }), { traceId: randomUUID() });
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    if (code !== 404) throw error;
  }
}

export async function completePasswordRecovery(userId: string, secret: string, password: string): Promise<void> {
  await traceAppwriteOperation("auth.recovery.update", () => getAdminServices().account.updateRecovery({ userId, secret, password }), { traceId: randomUUID() });
  forgetUser(userId);
}

/** Emails the session owner an Appwrite verification link that returns to `verifyUrl`. */
export async function sendEmailVerification(sessionSecret: string, verifyUrl: string): Promise<void> {
  await traceAppwriteOperation("auth.verification.create", () => getSessionServices(sessionSecret).account.createVerification({ url: verifyUrl }), { traceId: randomUUID() });
}

/** Appwrite refuses this for API keys (missing scope); the emailed secret is the credential. */
export async function completeEmailVerification(userId: string, secret: string): Promise<void> {
  await traceAppwriteOperation("auth.verification.update", () => getGuestServices().account.updateVerification({ userId, secret }), { traceId: randomUUID() });
  forgetUser(userId);
}

/** Account prefs key for the mobile number a member last paid with. Prefs are private to the account. */
const PAYMENT_PHONE_PREF = "paymentPhone";

/** The mobile number a member last gave at checkout, to pre-fill the next one. */
export function savedPaymentPhone(prefs: unknown): string | undefined {
  const value = typeof prefs === "object" && prefs !== null ? (prefs as Record<string, unknown>)[PAYMENT_PHONE_PREF] : undefined;
  return typeof value === "string" ? normalizeIndianMobile(value) ?? undefined : undefined;
}

/**
 * Sets the mobile number kept on the member's own account, or removes it (null), as the member, from
 * their settings. Prefs are replaced whole, so the stored ones (consent times) are kept. Throws on failure.
 */
export async function setPaymentPhone(sessionSecret: string, phone: string | null): Promise<void> {
  const { account } = getSessionServices(sessionSecret);
  const prefs = await account.getPrefs();
  if ((prefs[PAYMENT_PHONE_PREF] ?? null) === phone) return;
  const next = { ...prefs };
  if (phone) next[PAYMENT_PHONE_PREF] = phone;
  else delete next[PAYMENT_PHONE_PREF];
  await account.updatePrefs({ prefs: next });
  forgetSession(sessionSecret);
}

/** Account prefs keys for the optional public displays. Other features read `prefs.showGoing` directly. */
export const SHOW_GOING_PREF = "showGoing";
export const SHOW_LEADERBOARD_PREF = "showLeaderboard";

/** The member's public display choices. Anything but an explicit `true` is off. */
export function publicDisplayPrefs(prefs: unknown): PublicDisplayPrefs {
  const values = typeof prefs === "object" && prefs !== null ? prefs as Record<string, unknown> : {};
  return { showGoing: values[SHOW_GOING_PREF] === true, showLeaderboard: values[SHOW_LEADERBOARD_PREF] === true };
}

/**
 * Saves the member's public display choices, as the member. Prefs are replaced whole, so the stored ones
 * (consent times, payment phone) are kept. Returns the saved choices. Throws on failure.
 */
export async function setPublicDisplayPrefs(sessionSecret: string, updates: Partial<PublicDisplayPrefs>): Promise<PublicDisplayPrefs> {
  const { account } = getSessionServices(sessionSecret);
  const prefs = await account.getPrefs();
  const next: Record<string, unknown> = { ...prefs };
  if (updates.showGoing !== undefined) next[SHOW_GOING_PREF] = updates.showGoing;
  if (updates.showLeaderboard !== undefined) next[SHOW_LEADERBOARD_PREF] = updates.showLeaderboard;
  const saved = publicDisplayPrefs(next);
  const current = publicDisplayPrefs(prefs);
  if (saved.showGoing !== current.showGoing || saved.showLeaderboard !== current.showLeaderboard) { await account.updatePrefs({ prefs: next }); forgetSession(sessionSecret); }
  return saved;
}

/**
 * Keeps the mobile number a member gave at checkout on their own account. Best effort: a failure is
 * logged and never stops the payment.
 */
export async function rememberPaymentPhone(sessionSecret: string | null, value: string): Promise<void> {
  const phone = normalizeIndianMobile(value);
  if (!sessionSecret || !phone) return;
  try {
    await setPaymentPhone(sessionSecret, phone);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    console.warn("[account] Checkout phone not saved", { code });
  }
}

export { APPWRITE_SESSION_COOKIE };
