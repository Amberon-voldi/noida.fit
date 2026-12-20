import { AppwriteException, IndexType, Query } from "node-appwrite";
import { loadScriptEnv } from "./lib/env";
import { getScriptConfig, getScriptDatabases } from "./lib/appwrite";

loadScriptEnv();

type Field =
  | { key: string; type: "string"; size: number; required?: boolean }
  | { key: string; type: "integer"; min: number; max: number; required?: boolean }
  | { key: string; type: "float"; min: number; max: number; required?: boolean }
  | { key: string; type: "boolean" }
  | { key: string; type: "datetime"; required?: boolean };
interface Index { key: string; attributes: string[]; unique?: boolean }
interface Table { variable: string; name: string; fields: Field[]; indexes: Index[] }

const id = (key: string, required = true): Field => ({ key, type: "string", size: 36, required });
const text = (key: string, size: number, required = false): Field => ({ key, type: "string", size, required });
const int = (key: string, max = 2_000_000_000, required = false): Field => ({ key, type: "integer", min: 0, max, required });
const time = (key: string, required = false): Field => ({ key, type: "datetime", required });
const flag = (key: string): Field => ({ key, type: "boolean" });

/**
 * The community tables (lib/community/*, docs/community-api.md in the .fit app): server-only rows, no client
 * grants. Each feature stays 503 FEATURE_OFF until its tables exist and their IDs are set.
 */
const TABLES: Table[] = [
  {
    // Row ID = the member's account ID. Settings JSON (privacy zones, visibility default, sync, notify toggles…).
    variable: "NEXT_PUBLIC_APPWRITE_COMMUNITY_SETTINGS_COLLECTION_ID", name: "Community settings",
    fields: [id("userId"), text("payload", 16_000, true)],
    indexes: [{ key: "community_settings_user", attributes: ["userId"], unique: true }],
  },
  {
    // Recorded activities. `route` holds the full encoded route: only ever sent trimmed to anyone but the owner.
    variable: "NEXT_PUBLIC_APPWRITE_MEMBER_ACTIVITIES_COLLECTION_ID", name: "Member activities",
    fields: [
      id("userId"), text("clientId", 64, true), text("sport", 8, true), text("title", 80, true), text("visibility", 12, true),
      time("startedAt", true), time("endedAt", true), int("movingMs", 86_400_000, true), int("distanceM", 1_000_000, true),
      int("elevationGainM", 50_000, true), int("steps", 300_000), text("route", 200_000), id("eventId", false), text("presence", 16), time("linkedAt"),
      text("meta", 2000), time("createdAt", true), time("updatedAt", true),
    ],
    indexes: [
      { key: "member_activities_client", attributes: ["userId", "clientId"], unique: true },
      { key: "member_activities_event", attributes: ["eventId"] },
      { key: "member_activities_started", attributes: ["startedAt"] },
    ],
  },
  {
    // Offline .fit passes (one row per pass, by jti) and members' "revoke everything before" rows. No keys here.
    variable: "NEXT_PUBLIC_APPWRITE_OFFLINE_PASSES_COLLECTION_ID", name: "Offline passes",
    fields: [
      id("userId"), text("kind", 8, true), text("jti", 32), text("kid", 32), text("deviceName", 60), time("issuedAt", true),
      time("expiresAt"), time("revokedAt"), int("revokedBefore", 4_000_000_000), time("updatedAt", true),
    ],
    indexes: [{ key: "offline_passes_user", attributes: ["userId"] }, { key: "offline_passes_updated", attributes: ["updatedAt"] }],
  },
  {
    // Offline scans as uploaded: the idempotency record per (event, device, clientId) and the audit trail.
    variable: "NEXT_PUBLIC_APPWRITE_OFFLINE_CHECKINS_COLLECTION_ID", name: "Offline check-ins",
    fields: [
      id("eventId"), text("deviceId", 64, true), text("clientId", 64, true), id("userId", false), text("status", 16, true), text("code", 40),
      time("scannedAt", true), id("operatorId"), text("result", 1000, true), text("flags", 1000), time("createdAt", true),
    ],
    indexes: [{ key: "offline_checkins_event", attributes: ["eventId"] }],
  },
  {
    // Following people (separate from following clubs). Row ID from (follower, followee); status following | requested.
    variable: "NEXT_PUBLIC_APPWRITE_FOLLOWS_COLLECTION_ID", name: "Follows",
    fields: [id("followerId"), id("followeeId"), text("status", 12, true), time("createdAt", true)],
    indexes: [{ key: "follows_follower", attributes: ["followerId"] }, { key: "follows_followee", attributes: ["followeeId"] }],
  },
  {
    variable: "NEXT_PUBLIC_APPWRITE_BLOCKS_COLLECTION_ID", name: "Blocks",
    fields: [id("blockerId"), id("blockedId"), time("createdAt", true)],
    indexes: [{ key: "blocks_blocker", attributes: ["blockerId"] }, { key: "blocks_blocked", attributes: ["blockedId"] }],
  },
  {
    // The admin queue: one row per (reporter, subject), with a snapshot of what was reported.
    variable: "NEXT_PUBLIC_APPWRITE_REPORTS_COLLECTION_ID", name: "Reports",
    fields: [
      id("reporterId"), text("subjectType", 16, true), text("subjectId", 64, true), id("subjectOwnerId", false), text("reason", 16, true),
      text("note", 500), text("snapshot", 4000, true), text("status", 12, true), time("createdAt", true),
    ],
    indexes: [{ key: "reports_subject", attributes: ["subjectType", "subjectId"] }, { key: "reports_status", attributes: ["status"] }],
  },
  {
    // One per event (row ID from the event), built once check-in closes; its content is read live.
    variable: "NEXT_PUBLIC_APPWRITE_SESSION_POSTS_COLLECTION_ID", name: "Session posts",
    fields: [id("eventId"), text("communitySlug", 120, true), time("createdAt", true)],
    indexes: [{ key: "session_posts_event", attributes: ["eventId"], unique: true }, { key: "session_posts_club", attributes: ["communitySlug"] }, { key: "session_posts_created", attributes: ["createdAt"] }],
  },
  {
    variable: "NEXT_PUBLIC_APPWRITE_KUDOS_COLLECTION_ID", name: "Kudos",
    fields: [text("subjectType", 16, true), id("subjectId"), id("userId"), text("ownerId", 36), time("createdAt", true), text("reaction", 12)],
    indexes: [{ key: "kudos_subject", attributes: ["subjectType", "subjectId"] }, { key: "kudos_user", attributes: ["userId"] }, { key: "kudos_owner", attributes: ["ownerId"] }],
  },
  {
    variable: "NEXT_PUBLIC_APPWRITE_COMMENTS_COLLECTION_ID", name: "Comments",
    fields: [text("subjectType", 16, true), id("subjectId"), id("authorId"), text("body", 500, true), text("clientId", 64, true), time("createdAt", true), flag("hidden")],
    indexes: [{ key: "comments_subject", attributes: ["subjectType", "subjectId"] }, { key: "comments_author", attributes: ["authorId"] }],
  },
  {
    variable: "NEXT_PUBLIC_APPWRITE_NOTIFICATIONS_COLLECTION_ID", name: "Notifications",
    fields: [
      id("userId"), text("kind", 24, true), text("groupKey", 120), text("actorIds", 2000, true), int("actorsCount", 1_000_000, true),
      text("subject", 400), text("commentPreview", 80), text("path", 200, true), flag("read"), time("at", true),
    ],
    indexes: [{ key: "notifications_user", attributes: ["userId"] }, { key: "notifications_group", attributes: ["userId", "groupKey"] }],
  },
  {
    // Expo push tokens (row ID from the token); a token moves to whoever registered it last.
    variable: "NEXT_PUBLIC_APPWRITE_PUSH_DEVICES_COLLECTION_ID", name: "Push devices",
    fields: [id("userId"), text("token", 240, true), text("platform", 8, true), time("updatedAt", true)],
    indexes: [{ key: "push_devices_user", attributes: ["userId"] }],
  },
  {
    // One per club and IST month (row ID from both); progress is computed from check-ins and activities.
    variable: "NEXT_PUBLIC_APPWRITE_CHALLENGES_COLLECTION_ID", name: "Club challenges",
    fields: [
      text("communitySlug", 120, true), text("month", 7, true), text("title", 80, true), text("metric", 16, true), int("target", 100_000_000, true),
      text("sports", 64), id("createdBy"), time("createdAt", true), time("updatedAt", true), time("notifiedAt"),
    ],
    indexes: [{ key: "challenges_club_month", attributes: ["communitySlug", "month"], unique: true }, { key: "challenges_month", attributes: ["month"] }],
  },
  {
    // Members' own posts (row ID from author and clientId). `photos` is a JSON list of /media paths.
    variable: "NEXT_PUBLIC_APPWRITE_MEMBER_POSTS_COLLECTION_ID", name: "Member posts",
    fields: [
      id("userId"), text("clientId", 64, true), text("body", 500), text("photos", 1000), id("eventId", false), text("eventSlug", 120),
      text("eventTitle", 200), text("clubName", 120), text("communitySlug", 120), time("createdAt", true), flag("hidden"),
    ],
    indexes: [
      { key: "member_posts_client", attributes: ["userId", "clientId"], unique: true },
      { key: "member_posts_user", attributes: ["userId"] },
      { key: "member_posts_created", attributes: ["createdAt"] },
    ],
  },
  {
    // Moments: stories pinned where the member stood (row ID from author and clientId). Followers see one for 24 h
    // (expiresAt); its author keeps it as an archive. Photo and voice note are private S3 objects (private/moments/).
    variable: "NEXT_PUBLIC_APPWRITE_MOMENTS_COLLECTION_ID", name: "Moments",
    fields: [
      id("userId"), text("clientId", 64, true), text("body", 280), flag("hasPhoto"), text("photoType", 16), flag("hasAudio"), int("audioMs", 120_000),
      { key: "lat", type: "float", min: -90, max: 90, required: true }, { key: "lng", type: "float", min: -180, max: 180, required: true },
      text("placeSlug", 120), text("placeName", 120), text("recordingStartedAt", 20), text("audience", 12, true),
      time("createdAt", true), time("expiresAt", true), flag("hidden"),
    ],
    indexes: [
      { key: "moments_client", attributes: ["userId", "clientId"], unique: true },
      { key: "moments_user", attributes: ["userId"] },
      { key: "moments_expires", attributes: ["expiresAt"] },
      { key: "moments_where", attributes: ["lat", "lng"] },
    ],
  },
  {
    // Who saw a moment (row ID from moment and viewer), for the author's "seen by" list and viewers' seen rings.
    variable: "NEXT_PUBLIC_APPWRITE_MOMENT_VIEWS_COLLECTION_ID", name: "Moment views",
    fields: [id("momentId"), id("viewerId"), id("ownerId"), time("at", true)],
    indexes: [{ key: "moment_views_moment", attributes: ["momentId"] }, { key: "moment_views_viewer", attributes: ["viewerId"] }],
  },
  {
    // Booking notices sent (row ID from the kind and the ticket or pass), so each confirmation and pass link goes once.
    variable: "NEXT_PUBLIC_APPWRITE_BOOKING_NOTICES_COLLECTION_ID", name: "Booking notices",
    fields: [text("kind", 12, true), text("subjectId", 64, true), id("userId"), id("eventId"), time("sentAt", true)],
    indexes: [{ key: "booking_notices_event", attributes: ["eventId"] }],
  },
];

async function waitFor(read: () => Promise<{ status: string }>, what: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const { status } = await read();
    if (status === "available") return;
    if (["failed", "stuck"].includes(status)) throw new Error(`${what} unavailable`);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${what} timed out`);
}

async function ensureTable(databaseId: string, { variable, name, fields, indexes }: Table): Promise<void> {
  const collectionId = process.env[variable]?.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!collectionId || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(collectionId)) {
    console.log(`SKIP ${name}: set ${variable} to switch it on.`);
    return;
  }
  const db = getScriptDatabases();
  let collection;
  try { collection = await db.getCollection({ databaseId, collectionId }); }
  catch (error) {
    if (!(error instanceof AppwriteException && error.code === 404)) throw error;
    const sameName = await db.listCollections({ databaseId, queries: [Query.equal("name", name)] });
    if (sameName.total) throw new Error(`A ${name} collection already exists. Use its ID; do not create a duplicate.`);
    collection = await db.createCollection({ databaseId, collectionId, name, permissions: [], documentSecurity: true });
  }
  // Routes, follows, blocks and reports are private: never readable from a browser.
  if (!collection.documentSecurity || collection.$permissions.length) throw new Error(`${name} collection must be private with document security; refusing to change existing ACLs`);
  for (const field of fields) {
    const attributes = await db.listAttributes({ databaseId, collectionId });
    const existing = attributes.attributes.find(attribute => attribute.key === field.key) as { type: string; required: boolean; size?: number } | undefined;
    const required = field.type === "boolean" ? false : field.required === true;
    if (existing) {
      const type = field.type === "float" ? "double" : field.type;
      if ((existing.type !== type && existing.type !== field.type) || existing.required !== required || (field.type === "string" && existing.size !== field.size)) throw new Error(`${name} attribute mismatch: ${field.key}`);
      continue;
    }
    if (field.type === "string") await db.createStringAttribute({ databaseId, collectionId, key: field.key, size: field.size, required });
    else if (field.type === "integer") await db.createIntegerAttribute({ databaseId, collectionId, key: field.key, required, min: field.min, max: field.max });
    else if (field.type === "float") await db.createFloatAttribute({ databaseId, collectionId, key: field.key, required, min: field.min, max: field.max });
    else if (field.type === "boolean") await db.createBooleanAttribute({ databaseId, collectionId, key: field.key, required: false, xdefault: false });
    else await db.createDatetimeAttribute({ databaseId, collectionId, key: field.key, required });
    await waitFor(() => db.getAttribute({ databaseId, collectionId, key: field.key }) as Promise<{ status: string }>, `${name} attribute ${field.key}`);
  }
  const existingIndexes = await db.listIndexes({ databaseId, collectionId });
  for (const index of indexes) {
    const type = index.unique ? IndexType.Unique : IndexType.Key;
    const found = existingIndexes.indexes.find(item => item.key === index.key);
    if (found && (found.type !== type || JSON.stringify(found.attributes) !== JSON.stringify(index.attributes))) throw new Error(`${name} index mismatch: ${index.key}`);
    if (!found) await db.createIndex({ databaseId, collectionId, key: index.key, type, attributes: index.attributes });
    await waitFor(() => db.getIndex({ databaseId, collectionId, key: index.key }), `${name} index ${index.key}`);
  }
  console.log(`PASS ${name}`);
}

/** Explicit opt-in provisioning; never touches other tables, rows or ACLs. Safe to re-run. */
async function main() {
  const { databaseId } = getScriptConfig();
  for (const table of TABLES) await ensureTable(databaseId, table);
  console.log("Community schemas ready for every configured table. Existing platform collections, rows and ACLs were not changed.");
}
main().catch(error => {
  console.error(error instanceof Error && !(error instanceof AppwriteException) ? error.message : "Community setup failed. Check configuration and schema-management key scopes; no credentials printed.");
  process.exitCode = 1;
});
