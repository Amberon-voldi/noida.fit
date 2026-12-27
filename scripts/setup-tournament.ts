import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { AppwriteException, IndexType, Query } from "node-appwrite";
import { loadScriptEnv } from "./lib/env";
import { getScriptConfig, getScriptDatabases } from "./lib/appwrite";

loadScriptEnv();
// The production settings that aren't secret. Anything already set (.env, the shell) wins.
process.loadEnvFile("deploy/aws/public.env");
process.env.NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID ||= "tournament_entries";

/** Asks for the API key when it isn't set, without showing or saving it. */
async function askForKey(): Promise<void> {
  if (process.env.APPWRITE_KEY || !process.stdin.isTTY) return;
  process.stdout.write("Appwrite API key (hidden): ");
  const prompt = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: true });
  process.env.APPWRITE_KEY = (await prompt.question("")).trim();
  prompt.close();
  process.stdout.write("\n");
}

type Field = { key: string; type: "string"; size: number; required: boolean } | { key: string; type: "integer"; min: number; max: number } | { key: string; type: "datetime" };
interface Table { variable: string; name: string; fields: Field[]; indexes: [key: string, attribute: string][] }

/** Winter Rally registrations (lib/tournament/service.ts): server-only rows, no client grants. */
const TABLES: Table[] = [{
  variable: "NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID", name: "Tournament entries", indexes: [["entries_tournament", "tournament"], ["entries_user", "userId"]],
  fields: [
    { key: "tournament", type: "string", size: 40, required: true },
    { key: "userId", type: "string", size: 36, required: true },
    { key: "status", type: "string", size: 20, required: true },
    { key: "name", type: "string", size: 60, required: true },
    { key: "phone", type: "string", size: 10, required: true },
    { key: "email", type: "string", size: 320, required: true },
    // Paise.
    { key: "amount", type: "integer", min: 1, max: 100_000_000 },
    { key: "paymentRef", type: "string", size: 200, required: false },
    // The ID photo's name in private storage; empty once deleted.
    { key: "idFile", type: "string", size: 120, required: false },
    // Players, categories, partners, BBQ and guardian, as JSON. Over 16,383 characters it is stored outside the row:
    // any smaller and the columns together pass MariaDB's 65,535-byte row limit.
    { key: "payload", type: "string", size: 65_535, required: true },
    { key: "createdAt", type: "datetime" },
  ],
}];

/** What was being set up, for the error message. */
let step = "connecting";

async function waitFor(read: () => Promise<{ status: string }>, what: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const { status } = await read();
    if (status === "available") return;
    if (["failed", "stuck"].includes(status)) throw new Error(`${what} unavailable`);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${what} timed out`);
}

async function ensureTable(databaseId: string, { variable, name, fields, indexes: wanted }: Table): Promise<void> {
  const id = process.env[variable];
  if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(id)) throw new Error(`Set ${variable} (e.g. tournament_entries) first`);
  const db = getScriptDatabases();
  step = `table ${id}`;
  let collection;
  try { collection = await db.getCollection({ databaseId, collectionId: id }); }
  catch (error) {
    if (!(error instanceof AppwriteException && error.code === 404)) throw error;
    const sameName = await db.listCollections({ databaseId, queries: [Query.equal("name", name)] });
    if (sameName.total) throw new Error(`A ${name} collection already exists. Use its ID; do not create a duplicate.`);
    collection = await db.createCollection({ databaseId, collectionId: id, name, permissions: [], documentSecurity: true });
  }
  // Players' details are private: never readable from a browser.
  if (!collection.documentSecurity || collection.$permissions.length) throw new Error(`${name} collection must be private with document security; refusing to change existing ACLs`);
  for (const field of fields) {
    step = `column ${field.key}`;
    const attributes = await db.listAttributes({ databaseId, collectionId: id });
    const existing = attributes.attributes.find(attribute => attribute.key === field.key) as { type: string; required: boolean; size?: number } | undefined;
    if (existing) {
      const required = field.type === "string" ? field.required : true;
      if (existing.type !== field.type || existing.required !== required || (field.type === "string" && existing.size !== field.size)) throw new Error(`${name} attribute mismatch: ${field.key}`);
      continue;
    }
    if (field.type === "string") await db.createStringAttribute({ databaseId, collectionId: id, key: field.key, size: field.size, required: field.required });
    else if (field.type === "integer") await db.createIntegerAttribute({ databaseId, collectionId: id, key: field.key, required: true, min: field.min, max: field.max });
    else await db.createDatetimeAttribute({ databaseId, collectionId: id, key: field.key, required: true });
    await waitFor(() => db.getAttribute({ databaseId, collectionId: id, key: field.key }) as Promise<{ status: string }>, `${name} attribute ${field.key}`);
  }
  const { indexes } = await db.listIndexes({ databaseId, collectionId: id });
  for (const [key, attribute] of wanted) {
    step = `index ${key}`;
    const index = indexes.find(item => item.key === key);
    if (index && (index.type !== "key" || JSON.stringify(index.attributes) !== JSON.stringify([attribute]))) throw new Error(`${name} index mismatch: ${key}`);
    if (!index) await db.createIndex({ databaseId, collectionId: id, key, type: IndexType.Key, attributes: [attribute] });
    await waitFor(() => db.getIndex({ databaseId, collectionId: id, key }), `${name} index ${key}`);
  }
}

/** Explicit opt-in provisioning; never touches other tables, rows or ACLs. Safe to re-run. */
async function main() {
  await askForKey();
  const { databaseId } = getScriptConfig();
  for (const table of TABLES) await ensureTable(databaseId, table);
  console.log("PASS private tournament schema ready. Existing platform collections, rows and ACLs were not changed.");
}
main().catch(error => {
  // Appwrite's error type and status only: its messages can carry configuration.
  console.error(error instanceof AppwriteException ? `Tournament setup failed at ${step}: ${error.type || "unknown"} (${error.code}). Safe to run again.` : `Tournament setup failed at ${step}: ${error instanceof Error ? error.message : "unknown"}`);
  process.exitCode = 1;
});
