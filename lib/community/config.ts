import "server-only";

import { configuredId } from "@/lib/appwrite/config";
import { HttpError } from "@/lib/http";

/**
 * The community features' private tables (docs: the .fit app's docs/community-api.md). Each is optional: a
 * feature whose tables aren't configured answers 503 FEATURE_OFF, so the app hides it, as it does for
 * FRIENDS_NOT_CONFIGURED. Provisioned by `npm run appwrite:community` (scripts/setup-community.ts).
 */
export const COMMUNITY_TABLES = {
  settings: "NEXT_PUBLIC_APPWRITE_COMMUNITY_SETTINGS_COLLECTION_ID",
  activities: "NEXT_PUBLIC_APPWRITE_MEMBER_ACTIVITIES_COLLECTION_ID",
  offlinePasses: "NEXT_PUBLIC_APPWRITE_OFFLINE_PASSES_COLLECTION_ID",
  offlineCheckins: "NEXT_PUBLIC_APPWRITE_OFFLINE_CHECKINS_COLLECTION_ID",
  follows: "NEXT_PUBLIC_APPWRITE_FOLLOWS_COLLECTION_ID",
  blocks: "NEXT_PUBLIC_APPWRITE_BLOCKS_COLLECTION_ID",
  reports: "NEXT_PUBLIC_APPWRITE_REPORTS_COLLECTION_ID",
  sessionPosts: "NEXT_PUBLIC_APPWRITE_SESSION_POSTS_COLLECTION_ID",
  kudos: "NEXT_PUBLIC_APPWRITE_KUDOS_COLLECTION_ID",
  comments: "NEXT_PUBLIC_APPWRITE_COMMENTS_COLLECTION_ID",
  notifications: "NEXT_PUBLIC_APPWRITE_NOTIFICATIONS_COLLECTION_ID",
  devices: "NEXT_PUBLIC_APPWRITE_PUSH_DEVICES_COLLECTION_ID",
  challenges: "NEXT_PUBLIC_APPWRITE_CHALLENGES_COLLECTION_ID",
  /** Members' own posts (lib/community/member-posts.ts). */
  memberPosts: "NEXT_PUBLIC_APPWRITE_MEMBER_POSTS_COLLECTION_ID",
  /** One row per booking notice sent (lib/services/booking-notices.ts), so each goes once. Not a feature of its own. */
  bookingNotices: "NEXT_PUBLIC_APPWRITE_BOOKING_NOTICES_COLLECTION_ID",
  /** Moments: stories pinned where the member stood (lib/community/moments.ts), and who saw each. */
  moments: "NEXT_PUBLIC_APPWRITE_MOMENTS_COLLECTION_ID",
  momentViews: "NEXT_PUBLIC_APPWRITE_MOMENT_VIEWS_COLLECTION_ID",
} as const;

export type CommunityTable = keyof typeof COMMUNITY_TABLES;

/** Which tables each feature needs. A route checks its feature before anything else. */
export const FEATURES = {
  activities: ["settings", "activities"],
  offlineCheckin: ["offlinePasses", "offlineCheckins"],
  social: ["settings", "follows", "blocks", "reports"],
  posts: ["settings", "activities", "follows", "blocks", "sessionPosts", "kudos", "comments", "notifications", "devices"],
  feed: ["settings", "activities", "follows", "blocks", "sessionPosts", "kudos", "comments"],
  suggestions: ["settings", "follows", "blocks"],
  challenges: ["challenges"],
  memberPosts: ["settings", "follows", "blocks", "kudos", "comments", "memberPosts"],
  moments: ["settings", "follows", "blocks", "moments", "momentViews"],
} as const satisfies Record<string, readonly CommunityTable[]>;

export type Feature = keyof typeof FEATURES | "map";

export function tableId(table: CommunityTable): string {
  return configuredId(process.env[COMMUNITY_TABLES[table]]);
}

export function isTableConfigured(table: CommunityTable): boolean {
  return Boolean(tableId(table));
}

/** The offline pass needs its signing keys as well as its tables (lib/community/offline.ts). */
function extraRequirement(feature: Feature): boolean {
  if (feature === "offlineCheckin") return Boolean(process.env.OFFLINE_PASS_SIGNING_KEYS?.trim());
  if (feature === "map") return process.env.COMMUNITY_MAP_ENABLED === "true";
  return true;
}

export function isFeatureOn(feature: Feature): boolean {
  if (feature === "map") return extraRequirement(feature);
  return FEATURES[feature].every(isTableConfigured) && extraRequirement(feature);
}

export const featureOff = () => new HttpError(503, "FEATURE_OFF", "This isn’t switched on yet.");

export function requireFeature(...features: Feature[]): void {
  for (const feature of features) if (!isFeatureOn(feature)) throw featureOff();
}

/** A table's ID; Appwrite's collection_not_found (the setup hasn't run) reads as FEATURE_OFF too. */
export async function withTable<T>(table: CommunityTable, run: (id: string) => Promise<T>): Promise<T> {
  const id = tableId(table);
  if (!id) throw featureOff();
  try {
    return await run(id);
  } catch (error) {
    if (typeof error === "object" && error !== null && "type" in error && error.type === "collection_not_found") throw featureOff();
    throw error;
  }
}
