import "server-only";

import { createHash, randomBytes } from "node:crypto";
import {
  countAppwriteDocuments, createAppwriteDocument, deleteAppwriteDocument, getAppwriteDocument, listAppwriteDocuments, updateAppwriteDocument, Query,
  type AppwriteDocument,
} from "@/lib/appwrite/database";
import { withTable, type CommunityTable } from "@/lib/community/config";

/** Community rows are server-only: no document grants, every read goes through these routes' privacy rules. */
const PRIVATE: string[] = [];

export type Doc<T extends object> = AppwriteDocument<T>;

/** A stable document ID from its natural key, so a repeated write meets Appwrite's unique-ID conflict. */
export function keyId(prefix: string, ...parts: string[]): string {
  return `${prefix}${createHash("sha256").update(JSON.stringify(parts)).digest("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 36 - prefix.length)}`;
}

export function randomId(prefix: string): string {
  return `${prefix}${randomBytes(18).toString("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 20)}`;
}

const isCode = (error: unknown, code: number) => typeof error === "object" && error !== null && "code" in error && error.code === code;

export function listRows<T extends object>(table: CommunityTable, queries: string[] = []): Promise<Doc<T>[]> {
  return withTable(table, id => listAppwriteDocuments<T>(id, queries));
}

/** How many rows match, without reading them. */
export function countRows(table: CommunityTable, queries: string[] = []): Promise<number> {
  return withTable(table, id => countAppwriteDocuments(id, queries));
}

/** Rows whose `field` is any of `values`, in batches of Appwrite's 100-value `equal` limit. */
export async function listRowsIn<T extends object>(table: CommunityTable, field: string, values: string[], queries: string[] = []): Promise<Doc<T>[]> {
  const unique = [...new Set(values)];
  const out: Doc<T>[] = [];
  for (let index = 0; index < unique.length; index += 100) {
    out.push(...await listRows<T>(table, [Query.equal(field, unique.slice(index, index + 100)), ...queries]));
  }
  return out;
}

export function getRow<T extends object>(table: CommunityTable, id: string): Promise<Doc<T> | null> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(id)) return Promise.resolve(null);
  return withTable(table, collection => getAppwriteDocument<T>(collection, id));
}

/** Creates the row once; a second create with the same ID returns the stored one. */
export async function createRow<T extends object>(table: CommunityTable, id: string, data: T): Promise<{ row: Doc<T>; created: boolean }> {
  return withTable(table, async collection => {
    try {
      return { row: await createAppwriteDocument<T>(collection, data as never, id, PRIVATE), created: true };
    } catch (error) {
      if (!isCode(error, 409)) throw error;
      const existing = await getAppwriteDocument<T>(collection, id);
      if (!existing) throw error;
      return { row: existing, created: false };
    }
  });
}

export function updateRow<T extends object>(table: CommunityTable, id: string, data: Partial<T>): Promise<Doc<T>> {
  return withTable(table, collection => updateAppwriteDocument<T>(collection, id, data as never));
}

/** Creates or replaces the row. */
export async function putRow<T extends object>(table: CommunityTable, id: string, data: T): Promise<Doc<T>> {
  const { row, created } = await createRow(table, id, data);
  return created ? row : updateRow<T>(table, id, data);
}

export async function deleteRow(table: CommunityTable, id: string): Promise<boolean> {
  return withTable(table, async collection => {
    try {
      await deleteAppwriteDocument(collection, id);
      return true;
    } catch (error) {
      if (isCode(error, 404)) return false;
      throw error;
    }
  });
}

/** JSON kept in a string attribute; a malformed value reads as the fallback. */
export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export { Query };
