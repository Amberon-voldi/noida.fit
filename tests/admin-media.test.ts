import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { contentSchemas, contentTemplates } from "../lib/content-schema";
import { isMediaPath, sniffImageType } from "../lib/media";

// Synthetic Appwrite: Storage files and the audit collection, in memory. No real backend is contacted.
const admin = { id: "admin-test", labels: ["admin"] };
const originalFetch = globalThis.fetch;
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
let media: typeof import("../lib/admin/media");
let files: Map<string, { bucket: string; bytes: Uint8Array<ArrayBuffer>; mimeType: string; permissions: string[]; name: string; sizeOverride?: number }>;
let listCalls = 0;
let audits: { status: string; action: string; target: string }[];
let storageFailure: { code: number; type: string } | null;

before(async () => {
  Object.assign(process.env, {
    NEXT_PUBLIC_APPWRITE_ENDPOINT: "https://appwrite.test/v1", NEXT_PUBLIC_APPWRITE_PROJECT_ID: "media-test",
    APPWRITE_KEY: "synthetic-key", NEXT_PUBLIC_APPWRITE_DATABASE_ID: "media-test", NEXT_PUBLIC_APPWRITE_ADMIN_AUDIT_COLLECTION_ID: "audit",
    ...Object.fromEntries(["PROFILES", "FITNESS_IDS", "EVENTS", "RSVPS", "CHECKINS", "ACTIVITIES", "PLACES", "COMMUNITIES", "MEMBERSHIPS", "SAVED_ITEMS", "PARTICIPATIONS"].map(key => [`NEXT_PUBLIC_APPWRITE_COLLECTION_${key}`, key.toLowerCase()])),
  });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://appwrite.test", "tests never contact a real backend");
    const method = init?.method ?? "GET";
    const audit = /collections\/audit\/documents(?:\/([^/]+))?$/.exec(url.pathname);
    if (audit) {
      const body = JSON.parse(String(init?.body)) as { documentId?: string; data: { status: string; action?: string; target?: string } };
      if (method === "POST") audits.push({ status: body.data.status, action: String(body.data.action), target: String(body.data.target) });
      else audits.at(-1)!.status = body.data.status;
      return Response.json({ $id: audit[1] ?? body.documentId ?? "audit-row", ...body.data });
    }
    const storage = /^\/v1\/storage\/buckets\/([^/]+)\/files(?:\/([^/]+))?(\/view)?$/.exec(url.pathname);
    assert.ok(storage, `Unexpected SDK request: ${method} ${url.pathname}`);
    const [, bucket, id, view] = storage;
    if (storageFailure) return Response.json({ code: storageFailure.code, type: storageFailure.type, message: "Synthetic failure" }, { status: storageFailure.code });
    if (method === "POST") {
      const form = init?.body as FormData;
      const file = form.get("file") as File;
      const permissions = [...form.getAll("permissions[]")].map(String);
      files.set(String(form.get("fileId")), { bucket, bytes: new Uint8Array(await file.arrayBuffer()), mimeType: file.type, permissions, name: file.name });
      return Response.json({ $id: form.get("fileId"), bucketId: bucket }, { status: 201 });
    }
    if (method === "GET" && !id) {
      // listFiles: insertion order, with limit and cursorAfter like Appwrite's.
      const queries = [...url.searchParams].filter(([key]) => /^queries\[\d*\]$/.test(key)).map(([, value]) => value).map(query => JSON.parse(query) as { method: string; values?: unknown[] });
      const limit = Number(queries.find(query => query.method === "limit")?.values?.[0] ?? 25);
      const after = queries.find(query => query.method === "cursorAfter")?.values?.[0];
      const all = [...files].filter(([, file]) => file.bucket === bucket).map(([fileId, file]) => ({ $id: fileId, bucketId: bucket, $permissions: file.permissions, mimeType: file.mimeType, sizeOriginal: file.sizeOverride ?? file.bytes.length, name: file.name }));
      const start = after ? all.findIndex(file => file.$id === after) + 1 : 0;
      listCalls += 1;
      return Response.json({ total: all.length, files: all.slice(start, start + limit) });
    }
    const file = id ? files.get(id) : undefined;
    if (!file || file.bucket !== bucket) return Response.json({ code: 404, type: "storage_file_not_found", message: "Synthetic absent file" }, { status: 404 });
    if (view) return new Response(file.bytes, { headers: { "content-type": file.mimeType } });
    return Response.json({ $id: id, bucketId: bucket, $permissions: file.permissions, mimeType: file.mimeType, sizeOriginal: file.bytes.length, name: file.name });
  };
  media = await import("../lib/admin/media");
});
after(() => { globalThis.fetch = originalFetch; });
beforeEach(() => { files = new Map(); audits = []; storageFailure = null; process.env.NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA = "main"; });

test("an admin upload is audited, stored publicly readable in the bucket and served from /media", async t => {
  t.mock.method(console, "info", () => {});
  const result = await media.uploadAdminMedia(admin, new File([png], "../../evil name.svg", { type: "image/svg+xml" }), "Upload club banner");
  assert.match(result.path, /^\/media\/[a-zA-Z0-9]+$/);
  assert.equal(result.type, "image/png");
  const stored = files.get(result.id)!;
  assert.equal(stored.bucket, "main");
  assert.deepEqual(stored.permissions, ['read("any")']);
  assert.equal(stored.mimeType, "image/png", "type comes from the bytes, not the browser");
  assert.equal(stored.name, `listing-${result.id}.png`, "the operator's file name is not stored");
  assert.deepEqual(audits, [{ status: "completed", action: "media.upload", target: `media:${result.id}` }]);
  const served = await media.readPublicMedia(result.id);
  assert.equal(served?.type, "image/png");
  assert.deepEqual(new Uint8Array(served!.bytes), png);
});

test("uploads refuse non-admins, non-images, empty and oversized files before storage", async () => {
  await assert.rejects(media.uploadAdminMedia({ id: "member", labels: [] }, new File([png], "a.png"), "Upload club banner"), /Administrator/);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  await assert.rejects(media.uploadAdminMedia(admin, new File([svg], "logo.png", { type: "image/png" }), "Upload club logo"), /JPEG, PNG/);
  await assert.rejects(media.uploadAdminMedia(admin, new File([], "empty.png"), "Upload club logo"), /Choose an image/);
  await assert.rejects(media.uploadAdminMedia(admin, "not a file", "Upload club logo"), /Choose an image/);
  const large = new Uint8Array(5 * 1024 * 1024 + 1); large.set(jpeg);
  await assert.rejects(media.uploadAdminMedia(admin, new File([large], "big.jpg"), "Upload club banner"), /5 MB/);
  assert.equal(files.size, 0);
  assert.deepEqual(audits, []);
});

test("a missing bucket setting or a Storage refusal is explained and nothing is left half-done", async t => {
  t.mock.method(console, "info", () => {});
  delete process.env.NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA;
  await assert.rejects(media.uploadAdminMedia(admin, new File([png], "a.png"), "Upload club banner"), /NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA/);
  process.env.NEXT_PUBLIC_APPWRITE_BUCKET_MEDIA = "main";
  storageFailure = { code: 404, type: "storage_bucket_not_found" };
  await assert.rejects(media.uploadAdminMedia(admin, new File([png], "a.png"), "Upload club banner"), /bucket "main" was not found/);
  storageFailure = { code: 401, type: "general_unauthorized_scope" };
  await assert.rejects(media.uploadAdminMedia(admin, new File([png], "a.png"), "Upload club banner"), /files\.write/);
  assert.deepEqual(audits.map(row => row.status), ["failed", "failed"]);
  assert.equal(files.size, 0);
});

test("/media serves only public uploaded images, never other files in the bucket", async () => {
  files.set("private-doc", { bucket: "main", bytes: png, mimeType: "image/png", permissions: ['read("user:someone")'], name: "x.png" });
  files.set("public-pdf", { bucket: "main", bytes: new TextEncoder().encode("%PDF-1.7"), mimeType: "application/pdf", permissions: ['read("any")'], name: "x.pdf" });
  files.set("lying-type", { bucket: "main", bytes: new TextEncoder().encode("<html>"), mimeType: "image/png", permissions: ['read("any")'], name: "x.png" });
  files.set("other-bucket", { bucket: "secrets", bytes: png, mimeType: "image/png", permissions: ['read("any")'], name: "x.png" });
  for (const id of ["private-doc", "public-pdf", "lying-type", "other-bucket", "missing", "../main", "a/b"]) assert.equal(await media.readPublicMedia(id), null, id);
});

test("content accepts exact /media paths and image bytes are recognised by signature", () => {
  for (const value of ["/media/abc123", "/media/A.b_c-1"]) assert.ok(isMediaPath(value), value);
  for (const value of ["/media/", "/media/../secret", "/media/a/b", "/media/a?x=1", "/media/a#x", "/mediax/a", "/media/-a", undefined]) assert.equal(isMediaPath(value), false, String(value));
  const community = { ...contentTemplates.communities, id: "c" };
  assert.equal(contentSchemas.communities.parse({ ...community, bannerUrl: "/media/abc123", crestUrl: "/media/def456" }).bannerUrl, "/media/abc123");
  assert.throws(() => contentSchemas.communities.parse({ ...community, bannerUrl: "/media/../../etc" }));
  assert.equal(sniffImageType(png), "image/png");
  assert.equal(sniffImageType(jpeg), "image/jpeg");
  assert.equal(sniffImageType(new TextEncoder().encode("GIF89a......")), "image/gif");
  assert.equal(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(sniffImageType(new Uint8Array([0, 0, 0, 28, ...new TextEncoder().encode("ftypavif")])), "image/avif");
  assert.equal(sniffImageType(new TextEncoder().encode("<svg>")), null);
});

test("GET /media/<id> returns the image with one-day caching and locked-down headers, else 404", async () => {
  const { GET } = await import("../app/media/[fileId]/route");
  files.set("public1", { bucket: "main", bytes: jpeg, mimeType: "image/jpeg", permissions: ['read("any")'], name: "x.jpg" });
  files.set("private1", { bucket: "main", bytes: jpeg, mimeType: "image/jpeg", permissions: [], name: "x.jpg" });
  const ok = await GET(new Request("https://noida.fit/media/public1"), { params: Promise.resolve({ fileId: "public1" }) });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.equal(ok.headers.get("cache-control"), "public, max-age=86400");
  assert.match(ok.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), jpeg);
  const hidden = await GET(new Request("https://noida.fit/media/private1"), { params: Promise.resolve({ fileId: "private1" }) });
  assert.equal(hidden.status, 404);
  storageFailure = { code: 503, type: "general_server_error" };
  const down = await GET(new Request("https://noida.fit/media/public1"), { params: Promise.resolve({ fileId: "public1" }) });
  assert.equal(down.status, 503);
  assert.equal(down.headers.get("cache-control"), "no-store");
});

test("GET /media/<id> answers repeat requests from the edge cache without calling Appwrite", async () => {
  const { GET } = await import("../app/media/[fileId]/route");
  const store = new Map<string, Response>();
  const edge = { match: async (request: Request) => store.get(request.url)?.clone(), put: async (request: Request, response: Response) => { store.set(request.url, response); } };
  (globalThis as { caches?: unknown }).caches = { default: edge };
  try {
    files.set("cached1", { bucket: "main", bytes: jpeg, mimeType: "image/jpeg", permissions: ['read("any")'], name: "x.jpg" });
    const first = await GET(new Request("https://noida.fit/media/cached1?v=1"), { params: Promise.resolve({ fileId: "cached1" }) });
    assert.equal(first.status, 200);
    assert.deepEqual([...store.keys()], ["https://noida.fit/media/cached1"], "the cache key ignores query strings");
    files.clear();
    storageFailure = { code: 503, type: "general_server_error" };
    const second = await GET(new Request("https://noida.fit/media/cached1"), { params: Promise.resolve({ fileId: "cached1" }) });
    assert.equal(second.status, 200);
    assert.deepEqual(new Uint8Array(await second.arrayBuffer()), jpeg);
    const missing = await GET(new Request("https://noida.fit/media/never"), { params: Promise.resolve({ fileId: "never" }) });
    assert.equal(missing.status, 503);
    assert.equal(store.size, 1, "failures are never cached");
  } finally { delete (globalThis as { caches?: unknown }).caches; }
});

test("GET /media/<id>/share turns an upload into a 1200×630 JPEG link preview under 300 KB", async () => {
  const { GET } = await import("../app/media/[fileId]/share/route");
  const sharp = (await import("sharp")).default;
  const share = (fileId: string) => GET(new Request(`https://noida.fit/media/${fileId}/share`), { params: Promise.resolve({ fileId }) });
  // A real photo saved as a large PNG, like the banners organizers upload.
  const photo = readFileSync(new URL("../public/images/landing/running.webp", import.meta.url));
  const banner = new Uint8Array(await sharp(photo).resize(1672, 941).png().toBuffer());
  files.set("banner1", { bucket: "main", bytes: banner, mimeType: "image/png", permissions: ['read("any")'], name: "x.png" });
  const response = await share("banner1");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/jpeg");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.match(response.headers.get("content-security-policy") ?? "", /sandbox/);
  const preview = new Uint8Array(await response.arrayBuffer());
  const { format, width, height } = await sharp(preview).metadata();
  assert.deepEqual({ format, width, height }, { format: "jpeg", width: 1200, height: 630 });
  assert.ok(preview.length <= 300 * 1024 && preview.length < banner.length / 3, `${preview.length} of ${banner.length} bytes`);

  // A tall poster is fitted whole, never cropped: the red band at its very top survives.
  const poster = new Uint8Array(await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#ffffff" } })
    .composite([{ input: { create: { width: 1080, height: 100, channels: 3, background: "#ff0000" } }, top: 0, left: 0 }]).png().toBuffer());
  files.set("poster1", { bucket: "main", bytes: poster, mimeType: "image/png", permissions: ['read("any")'], name: "x.png" });
  const { data } = await sharp(new Uint8Array(await (await share("poster1")).arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
  const pixel = (x: number, y: number) => [...data.subarray((y * 1200 + x) * 3, (y * 1200 + x) * 3 + 3)];
  const [r, g] = pixel(600, 15);
  assert.ok(r > 200 && g < 90, `top of the poster is still red: ${pixel(600, 15)}`);
  assert.ok(pixel(600, 400).every(channel => channel > 230), "the poster's body is in frame");
  assert.ok(pixel(60, 400)[0] < 200, "the sides are the darkened backdrop, not stretched poster");

  // Same file rules as /media: private files 404, an unreadable image falls back to the original.
  files.set("private2", { bucket: "main", bytes: banner, mimeType: "image/png", permissions: [], name: "x.png" });
  assert.equal((await share("private2")).status, 404);
  files.set("odd1", { bucket: "main", bytes: png, mimeType: "image/png", permissions: ['read("any")'], name: "x.png" });
  const fallback = await share("odd1");
  assert.equal(fallback.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await fallback.arrayBuffer()), png);
});

test("listing pages share uploaded images through their preview version, with its size declared", async () => {
  const { listingMetadata } = await import("../components/discovery/metadata");
  const uploaded = listingMetadata({ title: "BCC run", description: "A run", path: "/event/bcc", image: "/media/abc123" });
  const expected = [{ url: "/media/abc123/share", width: 1200, height: 630, type: "image/jpeg", alt: "BCC run" }];
  assert.deepEqual(uploaded.openGraph?.images, expected);
  assert.deepEqual(uploaded.twitter?.images, expected);
  const external = listingMetadata({ title: "Park", description: "A park", path: "/place/park", image: "https://images.unsplash.com/photo-1" });
  assert.deepEqual(external.openGraph?.images, [{ url: "https://images.unsplash.com/photo-1", alt: "Park" }]);
});

test("with S3 on, uploads go to the S3 bucket under media/<id> and are served from there, not Appwrite", async t => {
  t.mock.method(console, "info", () => {});
  const s3Module = await import("../lib/media-s3");
  const objects = new Map<string, { bytes: Uint8Array; type: string; bucket: string }>();
  s3Module.setS3ClientForTests({ async send(command) {
    const input = command.input as { Bucket: string; Key: string; Body?: Uint8Array; ContentType?: string };
    if ("Body" in input && input.Body) { objects.set(input.Key, { bytes: input.Body, type: input.ContentType!, bucket: input.Bucket }); return {}; }
    const found = objects.get(input.Key);
    if (!found) throw Object.assign(new Error("absent"), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => found.bytes } };
  } });
  process.env.MEDIA_S3_BUCKET = "noida-media";
  try {
    const result = await media.uploadListingImage(new File([jpeg], "me.jpg"));
    assert.equal(files.size, 0, "nothing written to Appwrite");
    const object = objects.get(`media/${result.id}`)!;
    assert.equal(object.bucket, "noida-media");
    assert.equal(object.type, "image/jpeg");
    const served = await media.readPublicMedia(result.id);
    assert.equal(served?.type, "image/jpeg");
    assert.equal(await media.readPublicMedia("missing123"), null);

    // An image from before the move: served from Appwrite on first view, and copied to S3.
    files.set("old123", { bucket: "main", bytes: png, mimeType: "image/png", permissions: ['read("any")'], name: "listing-old123.png" });
    const old = await media.readPublicMedia("old123");
    assert.equal(old?.type, "image/png");
    assert.ok(objects.has("media/old123"), "copied to S3 on first view");
  } finally {
    delete process.env.MEDIA_S3_BUCKET;
    s3Module.setS3ClientForTests(null);
  }
});

test("direct uploads: signed for the member's own staging key, size-capped, and readable only by them", async () => {
  const s3Module = await import("../lib/media-s3");
  const objects = new Map<string, Uint8Array>();
  let signed: { Key: string; Conditions: unknown[]; Expires: number } | null = null;
  s3Module.setS3ClientForTests({ async send(command) {
    const input = command.input as { Key: string; Body?: Uint8Array };
    if (input.Body) { objects.set(input.Key, input.Body); return {}; }
    const found = objects.get(input.Key);
    if (!found) throw Object.assign(new Error("absent"), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => found } };
  } }, (async (_client: unknown, options: { Key: string; Conditions: unknown[]; Expires: number }) => { signed = options; return { url: "https://s3.test/bucket", fields: { key: options.Key } }; }) as never);
  process.env.MEDIA_S3_BUCKET = "noida-media";
  try {
    const staged = await s3Module.createStagedUpload("member-1");
    assert.match(staged.upload, /^[a-f0-9]{24}$/);
    assert.equal(signed!.Key, `uploads/member-1/${staged.upload}`);
    assert.ok(JSON.stringify(signed!.Conditions).includes(`["content-length-range",1,${5 * 1024 * 1024}]`));
    assert.ok(signed!.Expires <= 600);
    objects.set(`uploads/member-1/${staged.upload}`, jpeg);
    const blob = await s3Module.readStagedUpload("member-1", staged.upload);
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), jpeg);
    // Someone else's upload, an expired one, and a malformed id are all refused.
    await assert.rejects(s3Module.readStagedUpload("member-2", staged.upload), /expired/);
    await assert.rejects(s3Module.readStagedUpload("member-1", "0".repeat(24)), /expired/);
    await assert.rejects(s3Module.readStagedUpload("member-1", "../media/x"), /isn’t valid/);
    // The staged photo then goes through the same checks as any upload.
    const stored = await media.uploadListingImage(blob);
    assert.equal(stored.type, "image/jpeg");
  } finally {
    delete process.env.MEDIA_S3_BUCKET;
    s3Module.setS3ClientForTests(null);
  }
});

test("direct uploads are off without S3", async () => {
  const s3Module = await import("../lib/media-s3");
  await assert.rejects(s3Module.createStagedUpload("member-1"), /not available/);
});

test("the scheduled move copies old public Appwrite images to S3 in batches, skips the rest, and finishes", async t => {
  t.mock.method(console, "error", () => {});
  const s3Module = await import("../lib/media-s3");
  const objects = new Map<string, { bytes: Uint8Array; type: string }>();
  let failKey: string | null = null;
  s3Module.setS3ClientForTests({ async send(command) {
    const input = command.input as { Bucket: string; Key?: string; Body?: Uint8Array; ContentType?: string; Prefix?: string; ContinuationToken?: string };
    assert.equal(input.Bucket, "noida-media");
    if (input.Prefix !== undefined) {
      // Two keys a page, so continuation is exercised.
      const keys = [...objects.keys()].filter(key => key.startsWith(input.Prefix!)).sort();
      const start = Number(input.ContinuationToken ?? 0);
      return { Contents: keys.slice(start, start + 2).map(Key => ({ Key })), IsTruncated: start + 2 < keys.length, NextContinuationToken: String(start + 2) };
    }
    if (input.Body) {
      if (input.Key === failKey) throw Object.assign(new Error("denied"), { name: "AccessDenied" });
      objects.set(input.Key!, { bytes: input.Body, type: input.ContentType! }); return {};
    }
    throw new Error("unexpected S3 call");
  } });
  const pub = ['read("any")'];
  // 230 public images (more than two Appwrite pages), some already in S3, and files /media would never serve.
  for (let index = 0; index < 230; index += 1) files.set(`img${String(index).padStart(3, "0")}`, { bucket: "main", bytes: index % 2 ? png : jpeg, mimeType: index % 2 ? "image/png" : "image/jpeg", permissions: pub, name: "x" });
  for (const id of ["img000", "img001", "img150"]) objects.set(`media/${id}`, { bytes: jpeg, type: "image/jpeg" });
  files.set("private1", { bucket: "main", bytes: png, mimeType: "image/png", permissions: [], name: "x" });
  files.set("pdf1", { bucket: "main", bytes: new TextEncoder().encode("%PDF-1.7"), mimeType: "application/pdf", permissions: pub, name: "x" });
  files.set("liar1", { bucket: "main", bytes: new TextEncoder().encode("<html>"), mimeType: "image/png", permissions: pub, name: "x" });
  files.set("huge1", { bucket: "main", bytes: png, mimeType: "image/png", permissions: pub, name: "x", sizeOverride: 6 * 1024 * 1024 });
  files.set("elsewhere", { bucket: "other", bytes: png, mimeType: "image/png", permissions: pub, name: "x" });

  assert.equal(await media.moveAppwriteMediaToS3(40), null, "off without S3");
  process.env.MEDIA_S3_BUCKET = "noida-media";
  try {
    const first = await media.moveAppwriteMediaToS3(40);
    assert.deepEqual(first, { mediaCopied: 40, mediaFailed: 0, mediaRemaining: true });
    assert.equal(objects.get("media/img002")?.type, "image/jpeg");
    assert.equal(objects.get("media/img003")?.type, "image/png");
    failKey = "media/img200";
    let runs = 1;
    let last = first!;
    while (last.mediaRemaining) { last = (await media.moveAppwriteMediaToS3(40))!; runs += 1; assert.ok(runs < 20, "finishes"); }
    assert.equal(runs, 6, "227 to copy at 40 a run");
    assert.deepEqual(last, { mediaCopied: 27, mediaFailed: 1, mediaRemaining: false }, "a failing image is counted (and retried), never holds the run open");
    for (const id of ["private1", "pdf1", "liar1", "huge1", "elsewhere"]) assert.ok(!objects.has(`media/${id}`), id);
    assert.equal(objects.size, 230 - 1);
    failKey = null;
    assert.deepEqual(await media.moveAppwriteMediaToS3(40), { mediaCopied: 1, mediaFailed: 0, mediaRemaining: false }, "the failed one goes next time");
    listCalls = 0;
    assert.deepEqual(await media.moveAppwriteMediaToS3(40), { mediaCopied: 0, mediaFailed: 0, mediaRemaining: false }, "a re-run after the end copies nothing");
    assert.equal(listCalls, 3, "one pass over the bucket's pages");
  } finally {
    delete process.env.MEDIA_S3_BUCKET;
    s3Module.setS3ClientForTests(null);
  }
});
