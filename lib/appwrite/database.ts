import "server-only";

import { AppwriteException, ID, Permission, Query, Role } from "node-appwrite";
import type { Models } from "node-appwrite";
import { getAdminServices, getAppwriteDatabaseConfig } from "@/lib/appwrite/server";
import { traceAppwriteOperation } from "@/lib/appwrite/errors";
import { appwriteCollections } from "@/lib/appwrite/config";

export type AppwriteData = Record<string, unknown>;
export type AppwriteDocument<T extends object> = T & Models.Document;
export type AppwriteInput<T extends object> = Omit<T, keyof Models.Document>;

/** Appwrite owns its metadata. Never let caller-supplied $ fields reach a mutation. */
function stripSystemFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSystemFields);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !key.startsWith("$"))
      .map(([key, entry]) => [key, stripSystemFields(entry)]),
  );
}

function cleanData(data: object): Record<string, unknown> {
  return stripSystemFields(data) as Record<string, unknown>;
}

export function publicReadPermissions(): string[] {
  return [Permission.read(Role.any())];
}

/** All writes go through authenticated server code, even for a row's owner. */
export function userDocumentPermissions(userId: string): string[] {
  return [Permission.read(Role.user(userId))];
}

function queryMethod(query: string): string {
  const parsed: unknown = JSON.parse(query);
  if (!parsed || typeof parsed !== "object" || !("method" in parsed) || typeof parsed.method !== "string") {
    throw new Error("Invalid Appwrite query");
  }
  return parsed.method;
}

function logCollectionRead(collectionId: string): string {
  const configured = Object.entries(appwriteCollections).find(([, id]) => id && id === collectionId);
  // Server console only: never include credentials, queries, row IDs or row data.
  console.info("[Appwrite] Reading collection", {
    name: configured?.[0] ?? "unconfigured",
    id: configured?.[1] ?? "(unset)",
  });
  return configured?.[0] ?? "unconfigured";
}

/** Auto-paginate unbounded queries. An explicit Query.limit is honored as a bounded read. */
export async function listAppwriteDocuments<T extends object = AppwriteData>(
  collectionId: string,
  queries: string[] = [],
): Promise<AppwriteDocument<T>[]> {
  const collection = logCollectionRead(collectionId);
  return traceAppwriteOperation("database.list", () => listDocuments<T>(collectionId, queries), { collection });
}

/** How many documents match, without fetching them (Appwrite's `total`, one request). */
export async function countAppwriteDocuments(collectionId: string, queries: string[] = []): Promise<number> {
  const collection = logCollectionRead(collectionId);
  return traceAppwriteOperation("database.count", async () => {
    const { databases } = getAdminServices();
    const { databaseId } = getAppwriteDatabaseConfig();
    return (await databases.listDocuments({ databaseId, collectionId, queries: [...queries, Query.select(["$id"]), Query.limit(1)] })).total;
  }, { collection });
}

async function listDocuments<T extends object>(collectionId: string, queries: string[]): Promise<AppwriteDocument<T>[]> {
  const { databases } = getAdminServices();
  const { databaseId } = getAppwriteDatabaseConfig();
  if (queries.some((query) => queryMethod(query) === "limit")) {
    return (await databases.listDocuments<T & Models.Document>({ databaseId, collectionId, queries })).documents;
  }

  const documents: AppwriteDocument<T>[] = [];
  let pageQueries = [...queries, Query.limit(100)];
  while (true) {
    const result = await databases.listDocuments<T & Models.Document>({ databaseId, collectionId, queries: pageQueries });
    documents.push(...result.documents);
    if (result.documents.length < 100) break;
    pageQueries = [
      ...queries.filter((query) => !["offset", "cursorAfter", "cursorBefore"].includes(queryMethod(query))),
      Query.limit(100),
      Query.cursorAfter(result.documents[result.documents.length - 1].$id),
    ];
  }
  return documents;
}

/**
 * Public directory reads change rarely, so their results are shared across requests instead of re-reading whole
 * collections on every page view. A result is fresh for SHARED_READ_TTL_MS; after that it is still served
 * (stale-while-revalidate) for up to SHARED_READ_STALE_MS while one background read replaces it, so a visitor
 * never waits on Appwrite for a listing that was loaded recently. Older than that, or never loaded, the read
 * blocks as before. Any write through these helpers drops that collection on this instance (its next read
 * blocks); other instances converge with their next read after the TTL.
 */
const SHARED_READ_TTL_MS = 30_000;
const SHARED_READ_STALE_MS = 10 * 60_000;
/** A background refresh that hasn't settled by then (e.g. its instance was frozen mid-read) is started again. */
const SHARED_REFRESH_TIMEOUT_MS = 20_000;
const sharedReads = new Map<string, { expires: number; documents: AppwriteDocument<AppwriteData>[] }>();
const sharedRefreshes = new Map<string, number>();
/** Bumped by every write to a collection: a read that started before the write never stores its older result. */
const sharedGenerations = new Map<string, number>();

export function invalidateSharedReads(collectionId: string): void {
  sharedGenerations.set(collectionId, (sharedGenerations.get(collectionId) ?? 0) + 1);
  for (const key of sharedReads.keys()) if (key.startsWith(`${collectionId}\n`)) sharedReads.delete(key);
}

export async function listSharedAppwriteDocuments<T extends object = AppwriteData>(
  collectionId: string,
  queries: string[] = [],
): Promise<AppwriteDocument<T>[]> {
  const key = `${collectionId}\n${queries.join("\n")}`;
  const now = Date.now();
  const hit = sharedReads.get(key);
  if (hit && hit.expires > now) return hit.documents as AppwriteDocument<T>[];
  const read = async () => {
    const generation = sharedGenerations.get(collectionId) ?? 0;
    const documents = await listAppwriteDocuments<T>(collectionId, queries);
    if ((sharedGenerations.get(collectionId) ?? 0) === generation) {
      sharedReads.set(key, { expires: Date.now() + SHARED_READ_TTL_MS, documents: documents as AppwriteDocument<AppwriteData>[] });
    }
    return documents;
  };
  if (hit && now - hit.expires < SHARED_READ_STALE_MS) {
    const started = sharedRefreshes.get(key);
    if (!started || now - started > SHARED_REFRESH_TIMEOUT_MS) {
      sharedRefreshes.set(key, now);
      void read().catch(error => console.warn("[appwrite] Background refresh failed; serving the last copy", { collectionId, error: error instanceof Error ? error.name : "unknown" }))
        .finally(() => { if (sharedRefreshes.get(key) === now) sharedRefreshes.delete(key); });
    }
    return hit.documents as AppwriteDocument<T>[];
  }
  return read();
}

export async function getAppwriteDocument<T extends object = AppwriteData>(
  collectionId: string,
  documentId: string,
): Promise<AppwriteDocument<T> | null> {
  const collection = logCollectionRead(collectionId);
  return traceAppwriteOperation("database.get", async () => {
    const { databases } = getAdminServices();
    const { databaseId } = getAppwriteDatabaseConfig();
    try {
      return await databases.getDocument<T & Models.Document>({ databaseId, collectionId, documentId });
    } catch (error) {
      if (error instanceof AppwriteException && error.code === 404) return null;
      throw error;
    }
  }, { collection });
}

export async function createAppwriteDocument<T extends object = AppwriteData>(
  collectionId: string,
  data: AppwriteInput<T>,
  documentId = ID.unique(),
  permissions: string[] = [],
): Promise<AppwriteDocument<T>> {
  const { databases } = getAdminServices();
  const { databaseId } = getAppwriteDatabaseConfig();
  const result = await databases.createDocument({ databaseId, collectionId, documentId, data: cleanData(data), permissions });
  invalidateSharedReads(collectionId);
  return result as unknown as AppwriteDocument<T>;
}

export function upsertAppwriteDocument<T extends object = AppwriteData>(collectionId: string, data: AppwriteInput<T>, documentId?: string, permissions?: string[]): Promise<AppwriteDocument<T>>;
/** Retain the original ID-first calling convention for existing profile services. */
export function upsertAppwriteDocument<T extends object = AppwriteData>(collectionId: string, documentId: string, data: AppwriteInput<T>, permissions?: string[]): Promise<AppwriteDocument<T>>;
export async function upsertAppwriteDocument<T extends object = AppwriteData>(
  collectionId: string,
  dataOrId: AppwriteInput<T> | string,
  idOrData?: string | AppwriteInput<T>,
  permissions?: string[],
): Promise<AppwriteDocument<T>> {
  const data = typeof dataOrId === "string" ? idOrData : dataOrId;
  const documentId = typeof dataOrId === "string" ? dataOrId : typeof idOrData === "string" ? idOrData : ID.unique();
  if (!data || typeof data === "string") throw new Error("Appwrite document data is required");
  const { databases } = getAdminServices();
  const { databaseId } = getAppwriteDatabaseConfig();
  // Preserve existing ACLs unless the service explicitly supplies replacements.
  const result = await databases.upsertDocument({ databaseId, collectionId, documentId, data: cleanData(data), ...(permissions === undefined ? {} : { permissions }) });
  invalidateSharedReads(collectionId);
  return result as unknown as AppwriteDocument<T>;
}

export async function updateAppwriteDocument<T extends object = AppwriteData>(
  collectionId: string,
  documentId: string,
  data: AppwriteInput<T>,
): Promise<AppwriteDocument<T>> {
  const { databases } = getAdminServices();
  const { databaseId } = getAppwriteDatabaseConfig();
  const result = await databases.updateDocument({ databaseId, collectionId, documentId, data: cleanData(data) });
  invalidateSharedReads(collectionId);
  return result as unknown as AppwriteDocument<T>;
}

export async function deleteAppwriteDocument(collectionId: string, documentId: string): Promise<void> {
  const { databases } = getAdminServices();
  const { databaseId } = getAppwriteDatabaseConfig();
  await databases.deleteDocument({ databaseId, collectionId, documentId });
  invalidateSharedReads(collectionId);
}

export { Query };
