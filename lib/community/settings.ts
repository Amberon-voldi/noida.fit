import "server-only";

import { z } from "@/lib/zod";
import { randomBytes } from "node:crypto";
import { isTableConfigured } from "@/lib/community/config";
import { getRow, listRowsIn, parseJson, putRow } from "@/lib/community/store";

export type Visibility = "everyone" | "followers" | "only_me";
export const VISIBILITIES = ["everyone", "followers", "only_me"] as const;

export interface PrivacyZone { id: string; lat: number; lng: number; radiusM: 200 | 400 | 800 }
export interface NotifySettings { kudos: boolean; comments: boolean; follows: boolean; sessionPosts: boolean; challenges: boolean }

/** The community settings, kept beside the profile row (which has a fixed schema) in their own private table. */
export interface CommunitySettings {
  /** New activities' visibility when the upload doesn't say. */
  defaultActivityVisibility: Visibility;
  /** Activities stay on the phone until the member turns sync on (after the explainer). */
  activitySync: boolean;
  appearInSessionPosts: boolean;
  /** Shown in "Trained with" suggestions. Default: on, except for private profiles. */
  discoverable: boolean;
  /** Who may comment on the member's activities. */
  commentsFrom: "everyone" | "followers" | "nobody";
  notify: NotifySettings;
}

/** Stored, server-side extras: never returned as settings. */
export interface StoredSettings extends Partial<Omit<CommunitySettings, "notify">> {
  notify?: Partial<NotifySettings>;
  privacyZones?: PrivacyZone[];
  /** The newest feed item the member has seen (its time). */
  feedSeenAt?: string;
  /** "Trained with" suggestions the member dismissed: user ID → hidden until (ISO). */
  dismissed?: Record<string, string>;
  /**
   * Minors (docs § Privacy & safety). The server has no date of birth today: these are the hook for when it does
   * (set by the team, or a future sign-up step). Either makes the member a minor.
   */
  birthDate?: string;
  minor?: boolean;
  /** Commenting suspended until (ISO), after repeated confirmed reports. */
  commentBanUntil?: string;
}

interface SettingsRow { userId: string; payload: string }

export const DEFAULT_NOTIFY: NotifySettings = { kudos: true, comments: true, follows: true, sessionPosts: true, challenges: true };

export function resolveSettings(stored: StoredSettings, profileVisibility: "public" | "private" = "private"): CommunitySettings {
  return {
    defaultActivityVisibility: stored.defaultActivityVisibility ?? "followers",
    activitySync: stored.activitySync === true,
    appearInSessionPosts: stored.appearInSessionPosts !== false,
    discoverable: stored.discoverable ?? profileVisibility === "public",
    commentsFrom: stored.commentsFrom ?? "everyone",
    notify: { ...DEFAULT_NOTIFY, ...stored.notify },
  };
}

export function isMinor(stored: StoredSettings, now = new Date()): boolean {
  if (stored.minor === true) return true;
  if (!stored.birthDate) return false;
  const born = new Date(stored.birthDate);
  if (Number.isNaN(born.getTime())) return false;
  const adult = new Date(Date.UTC(born.getUTCFullYear() + 18, born.getUTCMonth(), born.getUTCDate()));
  return now < adult;
}

export async function readSettings(userId: string): Promise<StoredSettings> {
  if (!isTableConfigured("settings")) return {};
  const row = await getRow<SettingsRow>("settings", userId);
  return parseJson<StoredSettings>(row?.payload, {});
}

export async function readSettingsMany(userIds: string[]): Promise<Map<string, StoredSettings>> {
  if (!isTableConfigured("settings") || !userIds.length) return new Map();
  const rows = await listRowsIn<SettingsRow>("settings", "$id", userIds);
  return new Map(rows.map(row => [row.$id, parseJson<StoredSettings>(row.payload, {})]));
}

/** Read-modify-write of the member's stored settings. */
export async function writeSettings(userId: string, change: (current: StoredSettings) => StoredSettings): Promise<StoredSettings> {
  const next = change(await readSettings(userId));
  await putRow<SettingsRow>("settings", userId, { userId, payload: JSON.stringify(next) });
  return next;
}

export const settingsPatchSchema = z.object({
  defaultActivityVisibility: z.enum(VISIBILITIES).optional(),
  activitySync: z.boolean().optional(),
  appearInSessionPosts: z.boolean().optional(),
  discoverable: z.boolean().optional(),
  commentsFrom: z.enum(["everyone", "followers", "nobody"]).optional(),
  notify: z.object({ kudos: z.boolean(), comments: z.boolean(), follows: z.boolean(), sessionPosts: z.boolean(), challenges: z.boolean() }).partial().strict().optional(),
}).strict();

export async function updateSettings(userId: string, patch: z.infer<typeof settingsPatchSchema>, profileVisibility: "public" | "private" = "private"): Promise<CommunitySettings> {
  const next = await writeSettings(userId, current => {
    const merged: StoredSettings = { ...current, ...patch, notify: { ...current.notify, ...patch.notify } };
    // Minors' activities are at most "followers".
    if (isMinor(current) && merged.defaultActivityVisibility === "everyone") merged.defaultActivityVisibility = "followers";
    return merged;
  });
  return resolveSettings(next, profileVisibility);
}

// ---- Privacy zones ----

export const zonesInputSchema = z.object({
  zones: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    radiusM: z.union([z.literal(200), z.literal(400), z.literal(800)]),
  }).strict()).max(3, "Up to 3 privacy zones"),
}).strict();

export async function getPrivacyZones(userId: string): Promise<PrivacyZone[]> {
  return (await readSettings(userId)).privacyZones ?? [];
}

export async function setPrivacyZones(userId: string, input: z.infer<typeof zonesInputSchema>): Promise<PrivacyZone[]> {
  const zones = input.zones.map(zone => ({ id: zone.id ?? `z_${randomBytes(6).toString("base64url")}`, lat: zone.lat, lng: zone.lng, radiusM: zone.radiusM }));
  await writeSettings(userId, current => ({ ...current, privacyZones: zones }));
  return zones;
}
