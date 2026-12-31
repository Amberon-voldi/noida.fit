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
let failWrites = false;
const fees = { singles: 1_200_00, doubles: 2_400_00 };
const member = { id: "asha", name: "Asha K", email: "asha@example.test" };
const JPEG = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])]);
const sha512 = (value: string) => createHash("sha512").update(value).digest("hex");

before(async () => {
  Object.assign(process.env, { PAYU_MERCHANT_KEY: "synthKey", APPWRITE_CHECKIN_SECRET: "synthetic-check-in-secret-0123456789", NEXT_PUBLIC_APPWRITE_GIFT_GUESTS_COLLECTION_ID: "guests", PAYU_MERCHANT_SALT: "synthSalt", MEDIA_S3_BUCKET: "test-bucket", NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID: "entries", NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "t", APPWRITE_KEY: "synthetic", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "t", ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(name => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${name}`, name.toLowerCase()])) });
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
    if (url.pathname.includes("/users/")) return Response.json({ $id: url.pathname.split("/").pop(), status: true, name: "Member" });
    const [, collection, id] = /collections\/([^/]+)\/documents(?:\/([^/]+))?$/.exec(url.pathname)!;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const path = `${collection}/${id ?? body.documentId}`;
    if (!init?.method || init.method === "GET") {
      if (id) return rows.has(path) ? Response.json(rows.get(path)) : Response.json({ code: 404, type: "document_not_found", message: "absent" }, { status: 404 });
      const queries = [...url.searchParams.values()].map(value => JSON.parse(value));
      const documents = [...rows].filter(([key, row]) => key.startsWith(`${collection}/`) && queries.every(query => query.method === "equal" ? query.values.includes(row[query.attribute]) : query.method === "startsWith" ? String(row[query.attribute] ?? "").startsWith(query.values[0]) : true)).map(([, row]) => row);
      return Response.json({ total: documents.length, documents });
    }
    if (init.method === "DELETE") { rows.delete(path); return new Response(null, { status: 204 }); }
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
    if (input.Body && failWrites) throw new Error("denied");
    if (input.Body) { objects.set(input.Key, input.Body); return {}; }
    if (!objects.has(input.Key)) throw Object.assign(new Error("absent"), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => objects.get(input.Key)! } };
  } });
});
after(() => { globalThis.fetch = originalFetch; s3.setS3ClientForTests(null); delete process.env.MEDIA_S3_BUCKET; });
beforeEach(() => { rows.clear(); objects.clear(); transactions.clear(); failDeletes = false; failWrites = false; });

const player = (change: Partial<Player> = {}): Player => ({ name: "Asha K", phone: "9876543210", dob: "1970-05-01", gender: "female", rating: 3, bbq: "veg", ...change });
const partner = (change: Partial<Player> = {}) => player({ name: "Meera S", phone: "9876543211", bbq: "non-veg", ...change });
const problem = (id: string, lead: Player, other?: Player) => entryProblem(categoryById(id)!, lead, other);
const input = (change: Partial<RegistrationInput> = {}): RegistrationInput => ({ lead: player(), entries: [{ category: "50-wd", partner: partner() }], amount: 2_400_00, consent: true, ...change });
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
const paid = (result: Awaited<ReturnType<typeof service.startRegistration>>) => { assert.ok("fields" in result, "goes to PayU"); return result; };
const photos = (lead: unknown = JPEG) => ({ lead, partners: Array(6).fill(JPEG) });
const start = async (value = input(), photo: unknown = JPEG) => paid(await service.startRegistration(member, value, photos(photo), "https://noida.fit", fees, false));
const onlyRow = () => [...rows].find(([key]) => key.startsWith("entries/"))![1];

test("25 categories: Saturday has singles for both, men’s, women’s and Mixed Doubles, no Gender Neutral; 40+ is singles and Mixed", () => {
  assert.equal(CATEGORIES.length, 25);
  assert.equal(new Set(CATEGORIES.map(category => category.id)).size, 25);
  assert.deepEqual([...new Set(CATEGORIES.filter(category => category.day === 1).map(category => category.group))], ["40+", "50+", "55+", "60+", "100+ split age"]);
  const names = (group: string) => CATEGORIES.filter(category => category.group === group).map(category => category.name);
  assert.deepEqual(CATEGORIES.filter(category => category.group === "40+").map(category => category.name), ["Men’s Singles", "Women’s Singles", "Mixed Doubles"]);
  assert.ok(CATEGORIES.filter(category => category.day === 1).every(category => !/Gender Neutral/.test(category.name)));
  assert.deepEqual(names("60+"), ["Men’s Singles", "Women’s Singles", "Men’s Doubles", "Women’s Doubles", "Mixed Doubles"]);
  assert.deepEqual(names("100+ split age"), ["Men’s Doubles", "Women’s Doubles", "Mixed Doubles"]);
  // A woman of 43 sees Women’s Singles and Mixed Doubles in 40+.
  assert.deepEqual(CATEGORIES.filter(category => category.group === "40+" && !leadProblem(category, { dob: "1983-06-01", gender: "female" })).map(category => category.name), ["Women’s Singles", "Mixed Doubles"]);
  assert.deepEqual(names("55+"), names("50+"));
  const man = player({ name: "Ravi M", dob: "1984-06-01", gender: "male" }), woman = partner({ dob: "1985-02-01", gender: "female" });
  assert.equal(problem("40-xd", man, woman), null);
  assert.equal(problem("40-xd", man, partner({ dob: "1985-02-01", gender: "male" })), null, "two men");
  assert.equal(problem("40-xd", woman, player({ dob: "1980-02-01", gender: "other" })), null, "any gender");
  // Doubles go by the pair's ages added together; singles by the player's own.
  assert.equal(problem("40-xd", man, partner({ dob: "1990-02-01", gender: "female" })), null, "42 + 36");
  assert.equal(leadProblem(categoryById("60-wd")!, { dob: "2000-01-01", gender: "female" }), null, "a young lead can still pair up");
  assert.match(problem("60-md", player({ name: "Kabir T", dob: "2000-01-01", gender: "male" }), partner({ dob: "2001-01-01", gender: "male" }))!, /add up to 60/);
  assert.equal(leadProblem(categoryById("40-xd")!, { gender: "other" }), null);
  assert.match(problem("50-ms", man)!, /50 or older/);
});

test("Sunday's DUPR limits follow the poster", () => {
  const rated = (rating: number | null, change: Partial<Player> = {}) => player({ rating, ...change });
  const mate = (rating: number | null, change: Partial<Player> = {}) => partner({ rating, ...change });
  // Beginner + Intermediate: one under 3.2, both under 4.2.
  assert.equal(problem("open-bi", rated(3.1), mate(4.1)), null);
  assert.match(problem("open-bi", rated(3.3), mate(4.1))!, /under 3\.2/);
  // Intermediate + Advanced: one under 4.2, both under 4.5.
  assert.equal(problem("open-ia", rated(4.1), mate(4.4)), null);
  assert.match(problem("open-ia", rated(4.3), mate(4.4))!, /under 4\.2/);
  assert.match(problem("open-ia", rated(4.1), mate(4.5))!, /under 4\.5/);
  assert.equal(leadProblem(categoryById("open-ia")!, { rating: 4.6 }), "Rating too high");
  // Beginners: average 3.6 or lower.
  assert.equal(problem("open-b", rated(3.2), mate(4.0)), null);
  assert.match(problem("open-b", rated(3.5), mate(3.8))!, /3\.6 or lower/);
  // Boys/Girls: a 10 to 16-year-old with an Intermediate player under 4.2.
  const kid = mate(null, { dob: "2013-03-01" });
  assert.equal(problem("junior", rated(4.0), kid), null);
  assert.match(problem("junior", rated(4.3), kid)!, /Intermediate player must be rated under 4\.2/);
  assert.match(problem("junior", rated(4.0), mate(3))!, /10 to 16/);
  assert.equal(categoryById("junior")!.rule, "Ages 10–16, with an Intermediate player (DUPR under 4.2)");
});

test("₹1,200 a person per event, BBQ included; 0/10/15/20/25% for 1 to 5 events, singles and doubles alike", () => {
  const singles = ["50-ms", "55-ms", "60-ms"], doubles = ["40-xd", "50-md", "55-md", "60-md", "100-md"];
  const expected = [0, 10, 15, 20, 25];
  for (let n = 1; n <= 5; n++) {
    const pct = expected[n - 1];
    const d = quote(doubles.slice(0, n).map(category => ({ category })))!;
    assert.deepEqual([d.entryFees, d.people, d.discountPercent, d.total], [n * 2_400_00, n * 2, pct, n * 2_400_00 * (100 - pct) / 100], `doubles × ${n}`);
    // Singles exist in three groups, so the fourth and fifth events are doubles.
    const m = quote([...singles, "100-md", "40-xd"].slice(0, n).map(category => ({ category })))!;
    const fee = n * 1_200_00 + Math.max(0, n - 3) * 1_200_00;
    assert.deepEqual([m.entryFees, m.discountPercent, m.total], [fee, pct, fee * (100 - pct) / 100], `singles × ${n}`);
  }
  assert.equal(quote([{ category: "50-ms" }])!.total, 1_200_00, "one singles event: ₹1,200");
  assert.equal(quote([{ category: "50-md" }])!.total, 2_400_00, "one doubles event: ₹1,200 + ₹1,200");
  assert.equal(quote([{ category: "50-ms" }, { category: "50-md" }])!.total, 3_240_00, "₹3,600 less 10%");
  // Early bird: a further 10% on what's left, in whole rupees.
  assert.equal(quote([{ category: "50-ms" }], ENTRY_FEES, null, true)!.total, 1_080_00);
  assert.equal(quote([{ category: "50-ms" }, { category: "50-md" }], ENTRY_FEES, null, true)!.total, 2_916_00, "₹3,240 less 10%");
  assert.equal(quote(["50-ms", "55-ms", "60-ms", "40-xd", "50-md", "55-md"].map(category => ({ category })))!.discountPercent, 25, "six or more stay at 25%");
  assert.equal(quote([{ category: "nope" }]), null);
  assert.equal(quote([{ category: "50-ms" }], { singles: null, doubles: null }), null);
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
  assert.equal(problem("100-xd", player({ dob: "1967-01-01" }), partner({ dob: "1987-01-01" })), null);
  assert.match(problem("100-xd", player({ dob: "1967-01-01" }), partner({ dob: "1987-02-01" }))!, /add up to 100/);
  assert.equal(problem("junior", player(), partner({ dob: "2017-01-10" })), null, "10 on day 2");
  assert.match(problem("junior", player(), partner({ dob: "2017-01-11" }))!, /10 to 16/);
});

test("DUPR limits match the poster; players without a rating go to the venue", () => {
  const pair = (id: string, a: number | null, b: number | null) => problem(id, player({ rating: a }), partner({ rating: b }));
  assert.equal(pair("open-bi", 3.199, 4.199), null);
  assert.ok(pair("open-bi", 3.2, 4)); assert.ok(pair("open-bi", 3, 4.2)); assert.ok(pair("open-bi", null, 4.2));
  assert.equal(pair("open-ia", 4.199, 4.499), null); assert.ok(pair("open-ia", 4.2, 4.4)); assert.ok(pair("open-ia", 4, 4.5));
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
  assert.equal(form.fields.amount, "2400.00");
  assert.match(id, /^wr2_[a-f0-9]{24}$/);
  assert.equal(onlyRow().status, "pending");
  assert.deepEqual([...objects.keys()], [`media/ids/${id}`, `media/ids/${id}-p0`], "the player’s ID and the partner’s");
  const { txnid } = form.fields;
  transactions.set(txnid, { status: "success", unmappedstatus: "captured", mihpayid: "77", amt: "2400.00", udf1: id, udf2: "asha", udf5: "v2" });
  assert.deepEqual(await payments.settlePayuTransaction(txnid), { outcome: "paid", eventId: id });
  assert.deepEqual(await payments.settlePayuTransaction(txnid), { outcome: "paid", eventId: id }, "return page and webhook both settle");
  assert.equal(onlyRow().paymentRef, `payu:${txnid}:77`);
  assert.deepEqual(await payments.reconcilePayuPayments(), { checked: 1, settled: 0, pending: 0, refund: 0, failed: 0 }, "already recorded");
  transactions.set(`NF${"a".repeat(20)}`, { ...transactions.get(txnid), mihpayid: "78" });
  assert.equal((await payments.settlePayuTransaction(`NF${"a".repeat(20)}`)).outcome, "refund", "a second payment is never swallowed");
  await assert.rejects(service.resumePayment(member, id, "https://noida.fit"), code("ALREADY_PAID"));
});

test("a payment that doesn't match, or a missed one, is handled", async () => {
  const { fields } = await start();
  transactions.set(fields.txnid, { status: "success", mihpayid: "1", amt: "1.00", udf1: fields.udf1, udf2: "asha", udf5: "v2" });
  assert.equal((await payments.settlePayuTransaction(fields.txnid)).outcome, "refund");
  assert.equal(onlyRow().status, "pending");
  transactions.set(fields.txnid, { status: "success", mihpayid: "1", amt: "2400.00", udf1: fields.udf1, udf2: "asha", udf5: "v2" });
  assert.equal((await payments.reconcilePayuPayments()).settled, 1);
});

test("the server refuses a changed price, ineligible players, bad IDs and missing guardians, and saves nothing", async () => {
  await assert.rejects(start(input({ amount: 100 })), code("PRICE_CHANGED"));
  await assert.rejects(start(input({ entries: [{ category: "60-ws" }], amount: 1_200_00 })), code("NOT_ELIGIBLE"));
  await assert.rejects(start(input({ entries: [input().entries[0], input().entries[0]] })), code("CATEGORY_INVALID"));
  await assert.rejects(start(input(), null), code("ID_REQUIRED"));
  const twice = input({ entries: [{ category: "50-wd", partner: partner() }, { category: "open-b", partner: partner({ bbq: "veg" }) }], amount: 4_320_00 });
  await assert.rejects(start(twice), code("BBQ_MISMATCH"), "one BBQ choice a person");
  await assert.rejects(start({ ...twice, entries: twice.entries.map(entry => ({ ...entry, partner: partner() })), amount: 4_800_00 }), code("PRICE_CHANGED"), "the 10% is the server's to apply");
  await assert.rejects(start(input(), new Blob(["<svg onload=x>"], { type: "image/jpeg" })), code("ID_TYPE"));
  const junior = input({ entries: [{ category: "junior", partner: partner({ dob: "2014-01-01" }) }] });
  assert.equal(needsGuardian(junior.lead, junior.entries), true);
  await assert.rejects(start(junior), code("GUARDIAN_REQUIRED"));
  assert.equal(rows.size + objects.size, 0);
  await start({ ...junior, guardian: { name: "Parent K", phone: "+91 98765 43212" } });
  assert.equal(JSON.parse(String(onlyRow().payload)).guardian.phone, "9876543212");
});

test("with the shipped fees unset nobody can register", { skip: Boolean(ENTRY_FEES.singles && ENTRY_FEES.doubles) }, async () => {
  assert.equal(await service.isRegistrationReady(), false);
  await assert.rejects(service.startRegistration(member, input(), photos(), "https://noida.fit"), code("TOURNAMENT_NOT_CONFIGURED"));
});

test("only the owner can resume a payment, and only with a saved ID photo", async () => {
  const { fields } = await start();
  await assert.rejects(service.resumePayment({ ...member, id: "ravi" }, fields.udf1, "https://noida.fit"), code("REGISTRATION_NOT_FOUND"));
  assert.equal(paid(await service.resumePayment(member, fields.udf1, "https://noida.fit")).fields.amount, "2400.00");
  objects.clear();
  await assert.rejects(service.resumePayment(member, fields.udf1, "https://noida.fit"), code("ID_REQUIRED"));
});

test("the CSV neutralises formulas, and ID photos are deleted a week after the event, retrying failures", async () => {
  const { fields } = await start(input({ lead: player({ name: "=HYPERLINK(1)" }) }));
  assert.match(service.registrationsCsv(await service.listRegistrations()), /,'=HYPERLINK\(1\),/);
  const later = Date.parse("2027-01-18T00:00:00+05:30");
  assert.deepEqual(await service.purgeRegistrationIds(Date.parse("2027-01-17T12:00:00Z")), { deleted: 0, failed: 0 });
  failDeletes = failWrites = true;
  assert.deepEqual(await service.purgeRegistrationIds(later), { deleted: 0, failed: 1 });
  assert.equal(onlyRow().idFile, fields.udf1);
  failDeletes = failWrites = false;
  assert.deepEqual(await service.purgeRegistrationIds(later), { deleted: 2, failed: 0 }, "the player’s and the partner’s");
  assert.equal(objects.size, 0);
  assert.equal(await service.readRegistrationId(fields.udf1), null);
  assert.equal(await service.readRegistrationId(fields.udf1, 0), null);
  assert.deepEqual((await service.listRegistrations())[0].partnerIds, []);
});

test("no public address opens an ID photo, and one that can't be deleted is blanked", async () => {
  const { fields } = await start();
  const { readPublicMedia } = await import("../lib/admin/media");
  for (const id of [`ids/${fields.udf1}`, `ids%2F${fields.udf1}`, `../media/ids/${fields.udf1}`, fields.udf1]) assert.equal(await readPublicMedia(id).catch(() => null), null, id);
  assert.equal((await service.readRegistrationId(fields.udf1))?.type, "image/jpeg", "the admin route still reads it");
  failDeletes = true;
  assert.deepEqual(await service.purgeRegistrationIds(Date.parse("2027-01-18T00:00:00+05:30")), { deleted: 2, failed: 0 });
  assert.ok([...objects.values()].every(bytes => bytes.byteLength === 0));
});

test("every partner sends an ID photo, once however many events they play, and admins can open each", async () => {
  const kim = partner({ name: "Kim L", phone: "9876543212", dob: "1960-03-03" });
  const two = input({ entries: [{ category: "50-wd", partner: partner() }, { category: "open-b", partner: partner() }, { category: "100-xd", partner: kim }], amount: 7_200_00 * 85 / 100,
    partnerIdReads: [{ dob: "1970-05-01", year: 1970 }, null] });
  await assert.rejects(service.startRegistration(member, two, { lead: JPEG, partners: [JPEG] }, "https://noida.fit", fees, false), (error: { code: string; message: string }) => error.code === "ID_REQUIRED" && /Kim L’s ID/.test(error.message));
  assert.equal(rows.size + objects.size, 0, "nothing saved without every photo");
  const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]);
  const { fields } = paid(await service.startRegistration(member, two, { lead: JPEG, partners: [JPEG, png] }, "https://noida.fit", fees, false));
  assert.equal(objects.size, 3, "Meera once, Kim once");
  assert.equal((await service.readRegistrationId(fields.udf1, 1))?.type, "image/png");
  assert.equal(await service.readRegistrationId(fields.udf1, 2), null);
  const [row] = await service.listRegistrations();
  assert.deepEqual(row.partnerIds.map(item => [item.index, item.name, item.read]), [[0, "Meera S", { dob: "1970-05-01", year: 1970 }], [1, "Kim L", null]]);
});

test("PayU's form is signed over the registration ID", async () => {
  const { fields: f } = await start();
  assert.equal(f.hash, sha512([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email, f.udf1, f.udf2, f.udf3, f.udf4, f.udf5, "", "", "", "", "", "synthSalt"].join("|")));
});

// ---- As an event: discount codes, seats, the organizer's list and check-in ----

const organizer = { id: "venue", labels: [] as string[] };
const EVENT = "events/winter-rally-2";
const seats = () => [...rows].filter(([key]) => key.startsWith("rsvps/")).map(([, row]) => row);
const passes = () => [...rows].filter(([key]) => key.startsWith("guests/")).map(([, row]) => row);
async function addEvent(codes: { code: string; kind: "percent" | "flat"; value: number; maxUses?: number }[] = [], change: Record<string, unknown> = {}) {
  const { sealCoupons } = await import("../lib/coupons");
  const record = {
    id: "winter-rally-2", slug: "winter-rally-2", title: "Winter Rally 2.0", status: "published", demo: false, featured: false, attendeesCount: 0, category: "sports", activityId: "pb", communitySlug: "rr", communityName: "Rally & Roast",
    venueSlug: "rally-roast-sector-141", venueName: "Rally & Roast", sector: "Sector 141", description: "Two days of pickleball at Rally & Roast.", date: "2027-01-09", startTime: "07:00 AM", endTime: "08:00 PM",
    startsAt: "2027-01-09T01:30:00.000Z", endsAt: "2027-01-10T14:30:00.000Z", bookingClosesAt: "2027-01-08T12:30:00.000Z", capacity: 500, price: "₹1,000",
    tiers: [{ id: "single", name: "Singles", price: 1200 }, { id: "double", name: "Doubles team", price: 2400 }], organizerUserIds: ["venue"], coupons: sealCoupons(codes), ...change,
  };
  const { organizerUserIds: _ids, coupons: _coupons, tiers: _tiers, ...columns } = record; void _ids; void _coupons; void _tiers;
  rows.set(EVENT, { ...columns, organizerUserId: "venue", $id: "winter-rally-2", $updatedAt: "v1", payload: JSON.stringify(record) });
  for (const [collection, slug] of [["communities", "rr"], ["places", "rally-roast-sector-141"], ["activities", "pb"]]) rows.set(`${collection}/${slug}`, { $id: slug, slug, status: "published", payload: "{}" });
}
const register = (value: RegistrationInput, who = member) => service.startRegistration(who, value, photos(), "https://noida.fit", undefined, false);
async function pay(form: Awaited<ReturnType<typeof register>>, who = member.id, mihpayid = "9") {
  const { txnid, udf1, amount } = paid(form).fields;
  transactions.set(txnid, { status: "success", mihpayid, amt: amount, udf1, udf2: who, udf5: "v2" });
  return payments.settlePayuTransaction(txnid);
}

test("a code comes off entry fees after the multi-event discount, and its limit holds", async () => {
  const both = quote([{ category: "50-ms" }, { category: "50-md" }], fees, { kind: "percent", value: 50 })!;
  assert.deepEqual([both.discount, both.codeDiscount, both.total], [360_00, 1_620_00, 1_620_00]);
  assert.equal(quote([{ category: "50-ms" }], fees, { kind: "flat", value: 5000 })!.total, 0, "never below nothing");
  const once = input({ coupon: "rally20", amount: 1_920_00 });
  await assert.rejects(register(once), code("COUPON_INVALID"), "no event, no codes");
  await addEvent([{ code: "RALLY20", kind: "percent", value: 20, maxUses: 1 }]);
  assert.deepEqual(await service.quoteRegistrationCode("asha", "rally20"), { code: "RALLY20", kind: "percent", value: 20, label: "20% off" });
  await assert.rejects(register(input({ coupon: "RALLY20" })), code("PRICE_CHANGED"));
  const form = await register(once);
  assert.equal(paid(form).fields.amount, "1920.00");
  await assert.rejects(register(once, { ...member, id: "ravi" }), code("COUPON_USED_UP"), "held while Asha pays");
  await register(once);
  assert.equal((await pay(form)).outcome, "paid");
  await assert.rejects(register(once), code("COUPON_USED_UP"), "a paid use counts, even their own");
  const { listEventCoupons } = await import("../lib/services/event-coupons");
  assert.equal((await listEventCoupons(organizer, "winter-rally-2"))[0].uses, 2, "one paid, one still being paid");
});

test("fees stay ₹1,200 a person whatever the event's ticket types say; closing time and status come from the event", async () => {
  await addEvent([], { tiers: [{ id: "single", name: "Singles", price: 800 }, { id: "double", name: "Doubles team", price: 1500 }] });
  const { getTournamentSetup } = await import("../lib/tournament/event");
  assert.deepEqual((await getTournamentSetup()).fees, { singles: 1_200_00, doubles: 2_400_00 });
  await assert.rejects(register(input({ amount: 1_500_00 })), code("PRICE_CHANGED"), "an old price is refused");
  assert.equal((await getTournamentSetup(Date.parse("2027-01-08T12:30:00Z"))).state, "closed");
  await addEvent([], { bookingClosesAt: "2026-01-01T00:00:00.000Z" });
  await assert.rejects(register(input()), code("REGISTRATION_CLOSED"));
  await addEvent([], { status: "cancelled" });
  await assert.rejects(register(input()), code("REGISTRATION_CLOSED"));
});

test("paying seats every player once; the organizer sees entries; adding categories adds to the same seat", async () => {
  await addEvent();
  const form = await register(input());
  assert.equal((await pay(form)).outcome, "paid");
  assert.equal((await payments.settlePayuTransaction(paid(form).fields.txnid)).outcome, "paid", "return page and webhook both settle");
  assert.deepEqual(seats().map(row => [row.userId === "asha", row.status, row.amount ?? null]), [[true, "confirmed", 2_400_00], [false, "confirmed", null]]);
  assert.deepEqual(passes().map(row => [row.name, row.phone, row.linkId]), [["Meera S", "9876543211", "buddy:asha"]]);
  // More categories later, same partner: no new seats.
  const more = await register(input({ entries: [{ category: "open-b", partner: partner({ rating: null }) }], amount: 2_400_00 }));
  await pay(more, "asha", "10");
  // A different player, registered from the same account, gets a pass of their own.
  const child = await register(input({ lead: player({ name: "Ravi K", phone: "9876543212", gender: "male" }), entries: [{ category: "50-ms" }], amount: 1_200_00 }));
  await pay(child, "asha", "11");
  assert.equal(seats().length, 3); assert.equal(passes().length, 2);
  assert.deepEqual(await service.syncPaidSeats(), { issued: 0, failed: 0 }, "nothing left to do");

  const { getOrganizerEventSummary } = await import("../lib/services/organizer");
  const { guestListCsv } = await import("../lib/guest-csv");
  const summary = await getOrganizerEventSummary(organizer, { ...JSON.parse(String(rows.get(EVENT)!.payload)) });
  assert.equal(summary.revenue, 6_000_00);
  const of = (name: string) => summary.attendees.find(attendee => attendee.displayName === name)!;
  assert.deepEqual(of("Asha K").registration!.entries, [{ category: "50+ Women’s Doubles", partner: "Meera S" }, { category: "Gender Neutral Doubles Beginners", partner: "Meera S" }]);
  assert.deepEqual([of("Asha K").registration!.bbq, of("Meera S").registration!.bbq], ["veg", "non-veg"], "each player's BBQ, once");
  assert.deepEqual(of("Meera S").registration!.entries.map(entry => entry.partner), ["Asha K", "Asha K"]);
  assert.equal(of("Meera S").registration!.checkRating, true); assert.equal(of("Asha K").registration!.checkRating, false);
  assert.match(guestListCsv(summary.attendees), /Meera S,\d,Covered by partner’s entry,,9876543211,/);
  assert.equal(JSON.stringify(summary).includes("tournament-ids"), false, "no ID photos");
});

test("players paid before the event existed are seated once it does", async () => {
  await pay(await start());
  assert.equal(seats().length, 0);
  await addEvent();
  assert.deepEqual(await service.syncPaidSeats(), { issued: 2, failed: 0 });
});

test("a partner's pass checks in at the desk, on either day, once", async context => {
  await addEvent();
  await pay(await register(input()));
  const { checkInGuest } = await import("../lib/services/gifts");
  const pass = String(passes()[0].$id);
  await assert.rejects(checkInGuest(organizer, "winter-rally-2", pass), code("CHECKIN_CLOSED"));
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-10T04:00:00Z") });
  assert.equal((await checkInGuest(organizer, "winter-rally-2", pass)).displayName, "Meera S");
  assert.equal((await checkInGuest(organizer, "winter-rally-2", pass)).alreadyCheckedIn, true);
  await assert.rejects(checkInGuest({ id: "stranger", labels: [] }, "winter-rally-2", pass), code("ORGANIZER_REQUIRED"));
});

test("a code that covers everything registers without PayU, and the organizer can take it back", async () => {
  await addEvent([{ code: "FREE", kind: "percent", value: 100 }]);
  const free = input({ coupon: "FREE", entries: [{ category: "50-wd", partner: partner() }], amount: 0 });
  await assert.rejects(register({ ...free, coupon: undefined }), code("PRICE_CHANGED"));
  assert.deepEqual(await register(free), { free: true });
  assert.equal((await service.myRegistrations("asha"))[0].amount, 0);
  assert.equal(seats().length, 2);
  const lead = seats().find(row => row.userId === "asha")!;
  await assert.rejects(service.removeFreeRegistration({ id: "stranger", labels: [] }, Number(lead.seatNumber)), code("ORGANIZER_REQUIRED"));
  assert.equal(seats().length, 2);
  await service.removeFreeRegistration(organizer, Number(lead.seatNumber));
  assert.equal(seats().length, 0);
  assert.deepEqual(await service.myRegistrations("asha"), []);
  assert.deepEqual(await service.syncPaidSeats(), { issued: 0, failed: 0 });
});

test("nobody can buy a plain ticket or cancel a paid seat around the tournament page", async () => {
  await addEvent();
  const tickets = await import("../lib/services/participation");
  await assert.rejects(tickets.holdTicket("asha", "winter-rally-2", 1_000_00), code("REGISTER_ON_PAGE"));
  await assert.rejects(tickets.createRsvp("asha", "winter-rally-2"), code("REGISTER_ON_PAGE"));
  await assert.rejects(tickets.quoteTicketCoupon("asha", "winter-rally-2", "X"), code("REGISTER_ON_PAGE"));
  await pay(await register(input()));
  for (const seat of seats()) await assert.rejects(tickets.cancelRsvp(String(seat.userId), "winter-rally-2"), code("TICKET_PAID"));
});

test("two different players can't share a number, as their passes go by it", async () => {
  await assert.rejects(start(input({ entries: [{ category: "50-wd", partner: partner({ phone: "9876543210" }) }] })), code("PHONE_REPEATED"));
});

test("editing the event keeps both days", async () => {
  await addEvent();
  const { updateOrganizerEvent } = await import("../lib/services/organizer-events");
  const form = { title: "Winter Rally 2.0", description: "Two days of pickleball at Rally & Roast.", date: "2027-01-09", startTime: "08:00 AM", endTime: "09:00 PM", venueSlug: "rally-roast-sector-141", capacity: 400, price: "₹1,000", status: "published", tiers: [{ id: "single", name: "Singles", price: 1000 }, { id: "double", name: "Doubles team", price: 2000 }], bookingClosesAt: "2027-01-08T12:30:00.000Z" };
  await updateOrganizerEvent(organizer, "winter-rally-2", form, "v1");
  assert.equal(rows.get(EVENT)!.startsAt, "2027-01-09T02:30:00.000Z");
  assert.equal(rows.get(EVENT)!.endsAt, "2027-01-10T15:30:00.000Z");
});

test("the event an admin creates is valid, spans both days and carries the shipped fees", async () => {
  await addEvent(); rows.delete(EVENT);
  const { createTournamentEvent, getTournamentSetup, tournamentEventRecord } = await import("../lib/tournament/event");
  const { saveScopedEvent } = await import("../lib/admin/content");
  const value = { startTime: "07:00", endTime: "20:30" };
  await saveScopedEvent(tournamentEventRecord("admin", "pb", { slug: "rally-roast-sector-141", name: "Rally & Roast", sector: "Sector 141" }, value));
  assert.equal(rows.get(EVENT)!.endsAt, "2027-01-10T15:00:00.000Z");
  // The venue hosts it, with no club; a club that has the slug but isn't published can't.
  assert.equal(rows.get(EVENT)!.communitySlug, "rally-roast-sector-141");
  rows.set("communities/taken", { $id: "taken", slug: "rally-roast-sector-141", status: "draft", payload: "{}" });
  rows.delete(EVENT);
  await assert.rejects(saveScopedEvent(tournamentEventRecord("admin", "pb", { slug: "rally-roast-sector-141", name: "Rally & Roast", sector: "Sector 141" }, value)), code("INVALID_REFERENCE"));
  rows.delete("communities/taken");
  await saveScopedEvent(tournamentEventRecord("admin", "pb", { slug: "rally-roast-sector-141", name: "Rally & Roast", sector: "Sector 141" }, value));
  const setup = await getTournamentSetup();
  assert.deepEqual([setup.fees, setup.state, setup.hasEvent], [ENTRY_FEES, registrationState(), true]);
  await assert.rejects(createTournamentEvent({ id: "admin" }, value), code("EVENT_EXISTS"));
});

test("the early bird runs for the first 20 paid registrations, counted by the server", async () => {
  const early = quote([{ category: "50-wd" }], ENTRY_FEES, null, true)!.total;
  assert.equal(early, 2_160_00);
  // No paid registrations yet: the early price is the price, and the full one is refused.
  await assert.rejects(service.startRegistration(member, input(), photos(), "https://noida.fit", fees), code("PRICE_CHANGED"));
  paid(await service.startRegistration(member, input({ amount: early }), photos(), "https://noida.fit", fees));
  assert.equal(await service.earlyBirdLeft(), 20, "an unpaid try takes no place");
  for (let index = 0; index < 20; index++) rows.set(`${process.env.NEXT_PUBLIC_APPWRITE_TOURNAMENT_COLLECTION_ID || "tournament_entries"}/paid${index}`, { $id: `paid${index}`, tournament: "winter-rally-2", status: "paid" });
  assert.equal(await service.earlyBirdLeft(), 0);
  await assert.rejects(service.startRegistration(member, input({ amount: early }), photos(), "https://noida.fit", fees), code("PRICE_CHANGED"));
  paid(await service.startRegistration(member, input(), photos(), "https://noida.fit", fees));
});
