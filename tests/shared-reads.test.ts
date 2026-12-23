import assert from "node:assert/strict";
import { before, after, test } from "node:test";

let database: typeof import("../lib/appwrite/database");
const originalFetch = globalThis.fetch;
let reads = 0;
let version = "a";
let gate: Promise<void> | null = null;

before(async () => {
  Object.assign(process.env, { NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "swr-test", APPWRITE_KEY: "synthetic-runtime-key", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "swr-test", ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(name => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${name}`, name.toLowerCase()])) });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://appwrite.test");
    if ((init?.method ?? "GET") !== "GET") return Response.json({ $id: "doc", $collectionId: "events" });
    reads += 1;
    const answer = version;
    if (gate) await gate;
    return Response.json({ total: 1, documents: [{ $id: "doc", value: answer }] });
  };
  database = await import("../lib/appwrite/database");
});
after(() => { globalThis.fetch = originalFetch; });

const value = async (collection: string) => ((await database.listSharedAppwriteDocuments<{ value: string }>(collection))[0] as { value: string }).value;
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test("an expired listing is served at once while one background read refreshes it", async t => {
  t.mock.method(console, "warn", () => {});
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  reads = 0; version = "a";
  assert.equal(await value("events"), "a");
  assert.equal(await value("events"), "a");
  assert.equal(reads, 1, "fresh: one read for both");
  now += 31_000; version = "b";
  assert.equal(await value("events"), "a", "expired: the last copy, without waiting");
  assert.equal(await value("events"), "a");
  await settle();
  assert.equal(reads, 2, "one background refresh, not one per visitor");
  assert.equal(await value("events"), "b", "then the refreshed copy");
  now += 11 * 60_000; version = "c";
  assert.equal(await value("events"), "c", "too old to serve: the read waits for Appwrite");
});

test("a refresh that started before a write never puts the older result back", async t => {
  let now = 5_000_000;
  t.mock.method(Date, "now", () => now);
  version = "old";
  assert.equal(await value("places"), "old");
  now += 31_000;
  let release!: () => void;
  gate = new Promise(resolve => { release = resolve; });
  assert.equal(await value("places"), "old", "stale copy; a refresh is now waiting on Appwrite");
  database.invalidateSharedReads("places");
  gate = null; version = "new";
  release();
  await settle();
  assert.equal(await value("places"), "new", "read again after the write, not the pre-write refresh");
});
