import "server-only";

import { after } from "next/server";

import { z } from "@/lib/zod";
import { HttpError } from "@/lib/http";
import { paginate, parseInput, sortBy, type Page, type Viewer } from "@/lib/community/api";
import { isTableConfigured, requireFeature } from "@/lib/community/config";
import { loadGraph, loadPair, personRef, profileById, profilesByIds, type PersonRef } from "@/lib/community/people";
import { readSettings, resolveSettings, type NotifySettings } from "@/lib/community/settings";
import { createRow, deleteRow, getRow, keyId, listRows, parseJson, putRow, Query, randomId, updateRow, type Doc } from "@/lib/community/store";

export type NotificationKind = "kudos" | "comment" | "follow" | "follow_request" | "follow_accepted" | "session_post_ready" | "challenge_completed" | "comment_reply";
type Subject = { type: "activity" | "session_post" | "member_post" | "challenge" | "person"; id: string; title?: string };
export interface NotifyOptions {
  subject?: Subject;
  commentPreview?: string;
  /** Notifications with the same key, still unread, group into one that updates in place (kudos on one subject). */
  groupKey?: string;
}
export interface AppNotification {
  id: string; kind: NotificationKind; at: string; read: boolean;
  actors: PersonRef[]; actorsCount: number;
  subject?: Subject; commentPreview?: string; path: string;
}

interface NotificationRow {
  userId: string; kind: NotificationKind; groupKey?: string | null;
  /** Actor account IDs, newest first (at most 50). */
  actorIds: string; actorsCount: number;
  subject?: string | null; commentPreview?: string | null; path: string; read: boolean; at: string;
}
interface DeviceRow { userId: string; token: string; platform: "ios" | "android"; updatedAt: string }

const TOGGLE: Record<NotificationKind, keyof NotifySettings> = {
  kudos: "kudos", comment: "comments", comment_reply: "comments", follow: "follows", follow_request: "follows", follow_accepted: "follows",
  session_post_ready: "sessionPosts", challenge_completed: "challenges",
};
/** Pushes that may arrive between 22:00 and 07:00 IST. */
const QUIET_HOURS_EXEMPT = new Set<NotificationKind>(["session_post_ready", "comment_reply"]);

function pathOf(subject: Subject | undefined, actorUsername: string | undefined): string {
  if (subject?.type === "activity") return `/activity/${subject.id}`;
  if (subject?.type === "session_post") return `/session-post/${subject.id}`;
  if (subject?.type === "member_post") return `/post/${subject.id}`;
  if (subject?.type === "challenge") return `/challenge/${subject.id}`;
  if (subject?.type === "person") return `/people/${subject.id}`;
  return actorUsername ? `/people/${actorUsername}` : "/notifications";
}

export function inQuietHours(now = Date.now()): boolean {
  const hour = new Date(now + 330 * 60_000).getUTCHours();
  return hour >= 22 || hour < 7;
}

/**
 * Runs notification work after the response has gone, so the member who tapped isn't kept waiting on the
 * recipient's block check, the notification row and the push. Outside a request (tests, cron) it runs now and is
 * awaited as before. notify() never throws, so nothing is lost by not awaiting it in a request.
 */
export function notifyAfterResponse(task: () => Promise<unknown>): Promise<void> {
  try { after(task); return Promise.resolve(); } catch { return task().then(() => undefined); }
}

/**
 * Records a notification for `userId` and pushes it where set up. Never to oneself or across a block. With a
 * `groupKey` (kudos on one subject) it joins the unread notification with that key, updated in place. A no-op until
 * the notifications table exists; never fails the action that caused it.
 */
export async function notify(userId: string, kind: NotificationKind, actorId: string | null, options: NotifyOptions = {}, now = Date.now()): Promise<void> {
  if (!isTableConfigured("notifications") || userId === actorId) return;
  try {
    if (actorId && (await loadPair(userId, actorId)).blocked.has(actorId)) return;
    const at = new Date(now).toISOString();
    let row: Doc<NotificationRow> | null = null;
    if (options.groupKey) {
      const [existing] = await listRows<NotificationRow>("notifications", [Query.equal("userId", userId), Query.equal("groupKey", options.groupKey), Query.equal("read", false), Query.limit(1)]);
      if (existing) {
        const actors = parseJson<string[]>(existing.actorIds, []);
        const already = actorId ? actors.includes(actorId) : false;
        const next = actorId ? [actorId, ...actors.filter(id => id !== actorId)].slice(0, 50) : actors;
        row = await updateRow<NotificationRow>("notifications", existing.$id, {
          actorIds: JSON.stringify(next), actorsCount: existing.actorsCount + (already ? 0 : 1), at,
          ...(options.commentPreview ? { commentPreview: options.commentPreview.slice(0, 80) } : {}),
        });
      }
    }
    if (!row) {
      const actor = actorId ? await profileById(actorId) : null;
      // People are named by username, never by account ID.
      const subject = options.subject?.type === "person" ? (actor ? { type: "person" as const, id: actor.username } : undefined) : options.subject;
      ({ row } = await createRow<NotificationRow>("notifications", randomId("nt_"), {
        userId, kind, groupKey: options.groupKey ?? null, actorIds: JSON.stringify(actorId ? [actorId] : []), actorsCount: actorId ? 1 : 0,
        subject: subject ? JSON.stringify(subject) : null, commentPreview: options.commentPreview?.slice(0, 80) ?? null,
        // A request opens the list to accept or ignore it, not the requester's profile.
        path: kind === "follow_request" ? "/follow-requests" : pathOf(subject, actor?.username), read: false, at,
      }));
    }
    await push(userId, kind, row, now);
  } catch (error) {
    console.error("[Notifications] Not recorded", error instanceof HttpError ? error.code : error instanceof Error ? error.name : "unknown");
  }
}

// ---- Expo push: only with EXPO_PUSH_ENABLED=true (optional EXPO_ACCESS_TOKEN); tests intercept the request ----

const PUSH_TEXT: Record<NotificationKind, (name: string, count: number) => string> = {
  kudos: (name, count) => count > 1 ? `${name} and ${count - 1} ${count === 2 ? "other" : "others"} gave you kudos` : `${name} gave you kudos`,
  comment: name => `${name} commented`,
  comment_reply: name => `${name} replied in a conversation you’re in`,
  follow: name => `${name} started following you`,
  follow_request: name => `${name} asked to follow you`,
  follow_accepted: name => `${name} accepted your follow request`,
  session_post_ready: () => "Your session recap is ready",
  challenge_completed: () => "Your club completed its challenge",
};

async function push(userId: string, kind: NotificationKind, row: Doc<NotificationRow>, now: number): Promise<void> {
  if (process.env.EXPO_PUSH_ENABLED !== "true" || !isTableConfigured("devices")) return;
  const [profile, stored] = await Promise.all([profileById(userId), readSettings(userId)]);
  if (!profile?.notifications) return;
  if (!resolveSettings(stored, profile.visibility).notify[TOGGLE[kind]]) return;
  if (inQuietHours(now) && !QUIET_HOURS_EXEMPT.has(kind)) return;
  const devices = await listRows<DeviceRow>("devices", [Query.equal("userId", userId)]);
  if (!devices.length) return;
  const [actorId] = parseJson<string[]>(row.actorIds, []);
  const actor = actorId ? await profileById(actorId) : null;
  const body = PUSH_TEXT[kind](actor?.displayName ?? "Someone", row.actorsCount) + (row.commentPreview ? `: ${row.commentPreview}` : "");
  await sendExpo(devices.map(device => ({ to: device.token, title: "Dot fit", body, data: { path: row.path, id: row.$id }, sound: "default" })));
}

async function sendExpo(messages: Array<{ to: string; title: string; body: string; data: Record<string, string>; sound: "default" }>): Promise<void> {
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
    body: JSON.stringify(messages),
  });
  if (!response.ok) console.error("[Notifications] Expo push failed", response.status);
}

/**
 * A transactional push (a ticket confirmed, friends' passes ready) to every device the member registered, with
 * the app path it opens. Not kept in the notifications list and not behind the social toggles; skipped in quiet
 * hours (the email still goes) and while push is off. Best effort.
 */
export async function pushToUser(userId: string, message: { body: string; path: string }, now = Date.now()): Promise<void> {
  if (process.env.EXPO_PUSH_ENABLED !== "true" || !isTableConfigured("devices") || inQuietHours(now)) return;
  const devices = await listRows<DeviceRow>("devices", [Query.equal("userId", userId)]);
  if (devices.length) await sendExpo(devices.map(device => ({ to: device.token, title: "Dot fit", body: message.body, data: { path: message.path }, sound: "default" as const })));
}

// ---- Reading ----

export async function listNotifications(viewer: Viewer, cursor: string | null, limit: number): Promise<Page<AppNotification> & { unread: number }> {
  requireFeature("posts");
  const [rows, graph] = await Promise.all([listRows<NotificationRow>("notifications", [Query.equal("userId", viewer.id)]), loadGraph(viewer.id)]);
  const page = paginate(sortBy(rows, row => row.at, row => row.$id), row => row.at, row => row.$id, cursor, limit);
  const visibleActors = (row: NotificationRow) => parseJson<string[]>(row.actorIds, []).filter(id => !graph.blocked.has(id)).slice(0, 3);
  const profiles = await profilesByIds(page.items.flatMap(visibleActors));
  const items = page.items.map(row => {
    const subject = parseJson<Subject | null>(row.subject, null);
    return {
      id: row.$id, kind: row.kind, at: row.at, read: row.read === true,
      actors: visibleActors(row).flatMap(id => profiles.get(id) ? [personRef(profiles.get(id)!)] : []), actorsCount: row.actorsCount,
      ...(subject ? { subject } : {}), ...(row.commentPreview ? { commentPreview: row.commentPreview } : {}), path: row.path,
    };
  });
  return { items, nextCursor: page.nextCursor, unread: rows.filter(row => !row.read).length };
}

export const readSchema = z.object({ upTo: z.string().max(40).optional(), ids: z.array(z.string().max(40)).max(200).optional() }).strict();

/** Marks read: up to one notification (it and older), the listed ones, or (neither) all. */
export async function markRead(viewer: Viewer, value: unknown): Promise<{ unread: number }> {
  requireFeature("posts");
  const input = parseInput(readSchema, value);
  const rows = await listRows<NotificationRow>("notifications", [Query.equal("userId", viewer.id), Query.equal("read", false)]);
  let targets = rows;
  if (input.ids) targets = rows.filter(row => input.ids!.includes(row.$id));
  else if (input.upTo) {
    const anchor = await getRow<NotificationRow>("notifications", input.upTo);
    if (!anchor || anchor.userId !== viewer.id) throw new HttpError(404, "NOT_FOUND", "That notification isn’t there any more.");
    targets = rows.filter(row => row.at <= anchor.at);
  }
  for (const row of targets) await updateRow<NotificationRow>("notifications", row.$id, { read: true });
  return { unread: rows.length - targets.length };
}

/** Me.notifications, while the feature is on. */
export async function notificationsBadge(userId: string): Promise<{ unread: number } | undefined> {
  if (!isTableConfigured("notifications")) return undefined;
  const rows = await listRows<NotificationRow>("notifications", [Query.equal("userId", userId), Query.equal("read", false), Query.select(["read"])]);
  return { unread: rows.length };
}

// ---- Devices ----

export const deviceSchema = z.object({
  expoPushToken: z.string().regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/, "An Expo push token"),
  platform: z.enum(["ios", "android"]),
}).strict();
const deviceId = (token: string) => keyId("dv_", token);

/** A token belongs to whoever registered it last (a phone that changes hands moves to its new member). */
export async function registerDevice(viewer: Viewer, value: unknown): Promise<{ registered: true }> {
  requireFeature("posts");
  const input = parseInput(deviceSchema, value);
  await putRow<DeviceRow>("devices", deviceId(input.expoPushToken), { userId: viewer.id, token: input.expoPushToken, platform: input.platform, updatedAt: new Date().toISOString() });
  return { registered: true };
}

export async function removeDevice(viewer: Viewer, value: unknown): Promise<{ removed: true }> {
  requireFeature("posts");
  const input = parseInput(z.object({ expoPushToken: z.string().max(240) }).strict(), value);
  const row = await getRow<DeviceRow>("devices", deviceId(input.expoPushToken));
  if (row?.userId === viewer.id) await deleteRow("devices", row.$id);
  return { removed: true };
}
