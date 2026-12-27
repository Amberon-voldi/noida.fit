import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { CATEGORIES, categoryById, ENTRY_FEES, entryProblem, leadProblem, leadSoFar, needsGuardian, quote, registrationState, type Player, type RegistrationInput } from "../lib/tournament/winter-rally";

// Isolated transports for Appwrite, S3 and PayU: no credentials, uploads, payments or live mutations.
let service: typeof import("../lib/tournament/service");
let payments: typeof import("../lib/services/ticket-payments");
let s3: typeof import("../lib/media-s3");
const originalFetch = globalThis.fetch;
const rows = new Map<string, Record<string, unknown>>();
const objects = new Map<string, Uint8Array>();
const transactions = new Map<string, Record<string, unknown>>();
let failDeletes = false;
const fees = { singles: 1_000_00, doubles: 2_000_00 };
const member = { id: "asha", name: "Asha K", email: "asha@example.test" };
const JPEG = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])]);
const sha512 = (value: string) => createHash("sha512").update(value).digest("hex");

before(async () => {
  Object.assign(process.env, { PAYU_MERCHANT_KEY: "synthKey", PAYU_MERCHANT_SALT: "synthSalt", MEDIA_S3_BUCKET: "test-bucket", NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID: "entries", NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "t", APPWRITE_KEY: "synthetic", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "t", ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(name => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${name}`, name.toLowerCase()])) });
  delete process.env.PAYU_MODE;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "https://test.payu.in") {
      const form = new URLSearchParams(String(init?.body));
      if (form.get("command") === "get_Transaction_Details") return Response.json({ status: 1, Transaction_details: [...transactions].map(([txnid, detail]) => ({ txnid, status: detail.status })) });
      const txnid = form.get("var1")!;
      return Response.json({ transaction_details: { [txnid]: transactions.get(txnid) ?? { status: "Not Found" } } });
    }
    if (url.pathname.includes("/messaging/")) return Response.json({ $id: "m" }, { status: 201 });
    const [, collection, id] = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname)!;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const path = `${collection}/${id ?? body.documentId}`;
    if (!init?.method || init.method === "GET") {
      if (id) return rows.has(path) ? Response.json(rows.get(path)) : Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
      const queries = [...url.searchParams.values()].map(value => JSON.parse(value));
      const documents = [...rows].filter(([key, row]) => key.startsWith(`${collection}/`) && queries.every(query => query.method === "equal" ? query.values.includes(row[query.attribute]) : query.method === "startsWith" ? String(row[query.attribute] ?? "").startsWith(query.values[0]) : true)).map(([, row]) => row);
      return Response.json({ total: documents.length, documents });
    }
    if (init.method === "POST" && rows.has(path)) return Response.json({ code: 409, type: "document_already_exists", message: "conflict" }, { status: 409 });
    rows.set(path, { ...rows.get(path), ...body.data, $id: id ?? body.documentId });
    return Response.json(rows.get(path), { status: init.method === "POST" ? 201 : 200 });
  };
  service = await import("../lib/tournament/service");
  payments = await import("../lib/services/ticket-payments");
  s3 = await import("../lib/media-s3");
  s3.setS3ClientForTests({ async send(command) {
    const input = command.input as { Key: string; Body?: Uint8Array };
    if (command.constructor.name === "DeleteObjectCommand") { if (failDeletes) throw new Error("denied"); objects.delete(input.Key); return {}; }
    if (input.Body) { objects.set(input.Key, input.Body); return {}; }
    if (!objects.has(input.Key)) throw Object.assign(new Error("absent"), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => objects.get(input.Key)! } };
  } });
});
after(() => { globalThis.fetch = originalFetch; s3.setS3ClientForTests(null); delete process.env.MEDIA_S3_BUCKET; });
beforeEach(() => { rows.clear(); objects.clear(); transactions.clear(); failDeletes = false; });

const player = (change: Partial<Player> = {}): Player => ({ name: "Asha K", phone: "9876543210", dob: "1970-05-01", gender: "female", rating: 3, ...change });
const partner = (change: Partial<Player> = {}) => player({ name: "Meera S", phone: "9876543211", ...change });
const problem = (id: string, lead: Player, other?: Player) => entryProblem(categoryById(id)!, lead, other);
const input = (change: Partial<RegistrationInput> = {}): RegistrationInput => ({ lead: player(), entries: [{ category: "50-wd", partner: partner(), bbqVeg: 1, bbqNonVeg: 1 }], amount: 4_400_00, consent: true, ...change });
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
const start = (value = input(), photo: unknown = JPEG) => service.startRegistration(member, value, photo, "https://noida.fit", fees);
const onlyRow = () => [...rows].find(([key]) => key.startsWith("entries/"))![1];

test("the poster's 17 categories, each with its own ID", () => {
  assert.equal(CATEGORIES.length, 17);
  assert.equal(new Set(CATEGORIES.map(category => category.id)).size, 17);
});

test("discounts come off entry fees only; BBQ is full price per person per event", () => {
  const entry = (category: string, bbqVeg = 0) => ({ category, bbqVeg, bbqNonVeg: 0 });
  assert.deepEqual(quote([entry("50-ms", 1)], fees), { entryFees: 1_000_00, discountPercent: 0, discount: 0, bbqPlates: 1, bbq: 1_200_00, total: 2_200_00 });
  assert.equal(quote([entry("50-ms", 1), entry("50-md", 2)], fees)!.total, 2_700_00 + 3_600_00);
  assert.equal(quote([entry("50-ms"), entry("50-md"), entry("open-b", 1)], fees)!.total, 4_000_00 + 1_200_00);
  assert.equal(quote([entry("50-ms")], { singles: null, doubles: null }), null);
});

test("the shipped fees: 800 a singles player, 1,500 a doubles team", () => {
  const entry = (category: string, bbqVeg = 0) => ({ category, bbqVeg, bbqNonVeg: 0 });
  assert.equal(quote([entry("50-ms")])!.total, 800_00);
  assert.equal(quote([entry("50-md", 2)])!.total, 1_500_00 + 2_400_00);
  assert.equal(quote([entry("50-ms"), entry("50-md", 1)])!.total, 2_070_00 + 1_200_00);
  assert.equal(quote([entry("50-ms"), entry("50-md"), entry("open-b")])!.total, 3_040_00);
});

test("registration stays closed until both fees are set, and closes on time", () => {
  assert.equal(registrationState(Date.parse("2027-01-01"), { singles: 1, doubles: null }), "soon");
  assert.equal(registrationState(Date.parse("2027-01-01"), fees), "open");
  assert.equal(registrationState(Date.parse("2027-01-08T12:30:00Z"), fees), "closed");
});

test("age, gender and split-age rules use the age on the day", () => {
  const man = (dob: string) => player({ dob, gender: "male" });
  assert.equal(problem("50-ms", man("1977-01-09")), null, "turns 50 on day 1");
  assert.match(problem("50-ms", man("1977-01-10"))!, /50 or older/);
  assert.match(problem("50-ms", player())!, /men only/);
  assert.match(problem("50-wd", player())!, /partner/);
  assert.match(problem("50-wd", player(), player())!, /someone else/);
  assert.equal(problem("100-nd", player({ dob: "1967-01-01" }), partner({ dob: "1987-01-01" })), null);
  assert.match(problem("100-nd", player({ dob: "1967-01-01" }), partner({ dob: "1987-02-01" }))!, /add up to 100/);
  assert.equal(problem("junior", player(), partner({ dob: "2017-01-10" })), null, "10 on day 2");
  assert.match(problem("junior", player(), partner({ dob: "2017-01-11" }))!, /10 to 16/);
});

test("DUPR limits match the poster; players without a rating go to the venue", () => {
  const pair = (id: string, a: number | null, b: number | null) => problem(id, player({ rating: a }), partner({ rating: b }));
  assert.equal(pair("open-bi", 3.199, 4.199), null);
  assert.ok(pair("open-bi", 3.2, 4)); assert.ok(pair("open-bi", 3, 4.2)); assert.ok(pair("open-bi", null, 4.2));
  assert.equal(pair("open-ia", 4.499, 6), null); assert.ok(pair("open-ia", 4.5, 5));
  assert.equal(pair("open-b", 3.2, 4), null); assert.ok(pair("open-b", 3.3, 4));
  assert.equal(pair("open-b", null, 5), null);
});

test("the picker only hides a category when no partner could make it work", () => {
  const dobs = ["1920-01-01", "1950-01-01", "1970-01-01", "1974-01-01", "1990-01-01", "2014-01-01"], genders = ["male", "female", "other"] as const, ratings = [null, 1, 3, 3.6, 4.2, 4.5, 6.2, 6.3, 8];
  const everyone = dobs.flatMap(dob => genders.flatMap(gender => ratings.map(rating => ({ dob, gender, rating }))));
  for (const who of everyone) for (const category of CATEGORIES) {
    const possible = category.format === "singles" ? !entryProblem(category, player(who)) : everyone.some(other => !entryProblem(category, player(who), partner(other)));
    assert.equal(!leadProblem(category, { dob: who.dob, gender: who.gender, ...(who.rating === null ? {} : { rating: who.rating }) }), possible, `${category.id} ${JSON.stringify(who)}`);
  }
  assert.deepEqual(leadSoFar({ dob: "19", gender: "", rating: "" }), {});
  assert.ok(CATEGORIES.every(category => !leadProblem(category, {})), "nothing is hidden before the details are in");
});

test("a registration is saved unpaid with a private ID photo, then PayU's own record marks it paid once", async () => {
  const form = await start();
  const id = form.fields.udf1;
  assert.equal(form.fields.amount, "4400.00");
  assert.match(id, /^wr2_[a-f0-9]{24}$/);
  assert.equal(onlyRow().status, "pending");
  assert.deepEqual([...objects.keys()], [`private/tournament-ids/${id}`]);
  const { txnid } = form.fields;
  transactions.set(txnid, { status: "success", unmappedstatus: "captured", mihpayid: "77", amt: "4400.00", udf1: id, udf2: "asha", udf5: "v2" });
  assert.deepEqual(await payments.settlePayuTransaction(txnid), { outcome: "paid", eventId: id });
  assert.deepEqual(await payments.settlePayuTransaction(txnid), { outcome: "paid", eventId: id }, "return page and webhook both settle");
  assert.equal(onlyRow().paymentRef, `payu:${txnid}:77`);
  assert.deepEqual(await payments.reconcilePayuPayments(), { checked: 1, settled: 0, pending: 0, refund: 0, failed: 0 }, "already recorded");
  transactions.set(`NF${"a".repeat(20)}`, { ...transactions.get(txnid), mihpayid: "78" });
  assert.equal((await payments.settlePayuTransaction(`NF${"a".repeat(20)}`)).outcome, "refund", "a second payment is never swallowed");
  await assert.rejects(service.resumePayment(member, id, "https://noida.fit", fees), code("ALREADY_PAID"));
});

test("a payment that doesn't match, or a missed one, is handled", async () => {
  const { fields } = await start();
  transactions.set(fields.txnid, { status: "success", mihpayid: "1", amt: "1.00", udf1: fields.udf1, udf2: "asha", udf5: "v2" });
  assert.equal((await payments.settlePayuTransaction(fields.txnid)).outcome, "refund");
  assert.equal(onlyRow().status, "pending");
  transactions.set(fields.txnid, { status: "success", mihpayid: "1", amt: "4400.00", udf1: fields.udf1, udf2: "asha", udf5: "v2" });
  assert.equal((await payments.reconcilePayuPayments()).settled, 1);
});

test("the server refuses a changed price, ineligible players, bad IDs and missing guardians, and saves nothing", async () => {
  await assert.rejects(start(input({ amount: 100 })), code("PRICE_CHANGED"));
  await assert.rejects(start(input({ entries: [{ category: "60-wd", partner: partner(), bbqVeg: 1, bbqNonVeg: 1 }] })), code("NOT_ELIGIBLE"));
  await assert.rejects(start(input({ entries: [input().entries[0], input().entries[0]] })), code("CATEGORY_INVALID"));
  await assert.rejects(start(input(), null), code("ID_REQUIRED"));
  await assert.rejects(start(input(), new Blob(["<svg onload=x>"], { type: "image/jpeg" })), code("ID_TYPE"));
  const junior = input({ entries: [{ category: "junior", partner: partner({ dob: "2014-01-01" }), bbqVeg: 1, bbqNonVeg: 1 }] });
  assert.equal(needsGuardian(junior.lead, junior.entries), true);
  await assert.rejects(start(junior), code("GUARDIAN_REQUIRED"));
  assert.equal(rows.size + objects.size, 0);
  await start({ ...junior, guardian: { name: "Parent K", phone: "+91 98765 43212" } });
  assert.equal(JSON.parse(String(onlyRow().payload)).guardian.phone, "9876543212");
});

test("with the shipped fees unset nobody can register", { skip: Boolean(ENTRY_FEES.singles && ENTRY_FEES.doubles) }, async () => {
  assert.equal(await service.isRegistrationReady(), false);
  await assert.rejects(service.startRegistration(member, input(), JPEG, "https://noida.fit"), code("TOURNAMENT_NOT_CONFIGURED"));
});

test("only the owner can resume a payment, and only with a saved ID photo", async () => {
  const { fields } = await start();
  await assert.rejects(service.resumePayment({ ...member, id: "ravi" }, fields.udf1, "https://noida.fit", fees), code("REGISTRATION_NOT_FOUND"));
  assert.equal((await service.resumePayment(member, fields.udf1, "https://noida.fit", fees)).fields.amount, "4400.00");
  objects.clear();
  await assert.rejects(service.resumePayment(member, fields.udf1, "https://noida.fit", fees), code("ID_REQUIRED"));
});

test("the CSV neutralises formulas, and ID photos are deleted a week after the event, retrying failures", async () => {
  const { fields } = await start(input({ lead: player({ name: "=HYPERLINK(1)" }) }));
  assert.match(service.registrationsCsv(await service.listRegistrations()), /,'=HYPERLINK\(1\),/);
  const later = Date.parse("2027-01-18T00:00:00+05:30");
  assert.deepEqual(await service.purgeRegistrationIds(Date.parse("2027-01-17T12:00:00Z")), { deleted: 0, failed: 0 });
  failDeletes = true;
  assert.deepEqual(await service.purgeRegistrationIds(later), { deleted: 0, failed: 1 });
  assert.equal(onlyRow().idFile, `tournament-ids/${fields.udf1}`);
  failDeletes = false;
  assert.deepEqual(await service.purgeRegistrationIds(later), { deleted: 1, failed: 0 });
  assert.equal(objects.size, 0);
  assert.equal(await service.readRegistrationId(fields.udf1), null);
});

test("PayU's form is signed over the registration ID", async () => {
  const { fields: f } = await start();
  assert.equal(f.hash, sha512([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email, f.udf1, f.udf2, f.udf3, f.udf4, f.udf5, "", "", "", "", "", "synthSalt"].join("|")));
});
