import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { storyName, storyPath, storySeat, storySpotLabel, storyTime, storyTitle, storyWhen } from "../lib/story-card";
import type { Event } from "../types/event";

const ORIGIN = "https://noida.test";
const originalFetch = globalThis.fetch;
const fetched: string[] = [];
let storyResponse: typeof import("../lib/story-response").storyResponse;

const sample = (overrides: Partial<Event> = {}): Event => ({
  id: "sunday-social", slug: "sunday-social-run", title: "Sunday Social Run", category: "running", communitySlug: "bcc", communityName: "BCC Runners",
  venueSlug: "stadium", venueName: "Noida Stadium", sector: "Sector 21A", date: "2026-12-06", startTime: "04:00 PM", endTime: "06:00 PM", openEnded: true,
  price: "FREE", description: "", featured: false, attendeesCount: 0, status: "published", ...overrides,
});

before(async () => {
  // Same-site files come from public/; anything else (a CDN font or emoji) would be a network call in production.
  globalThis.fetch = async input => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    // next/og loads its own wasm and font from data: and file: URLs.
    if (!url.protocol.startsWith("http")) return originalFetch(input);
    fetched.push(url.href);
    if (url.origin !== ORIGIN) throw new Error(`unexpected fetch ${url.href}`);
    try { return new Response(await readFile(join(process.cwd(), "public", url.pathname))); } catch { return new Response("absent", { status: 404 }); }
  };
  ({ storyResponse } = await import("../lib/story-response"));
});
after(() => { globalThis.fetch = originalFetch; });

test("first names are cleaned to one printable word of at most 24 characters", () => {
  assert.equal(storyName("  riya  sharma "), "riya");
  assert.equal(storyName("<script>alert(1)</script>"), "script");
  assert.equal(storyName("D'Souza"), "D'Souza");
  assert.equal(storyName("अनन्या"), "अनन्या");
  assert.equal(storyName("A".repeat(40)), "A".repeat(24));
  for (const empty of [undefined, null, "", "   ", "1234", "🎉", "--"]) assert.equal(storyName(empty), undefined);
});

test("spot numbers must be small whole numbers", () => {
  assert.equal(storySeat("12"), 12);
  assert.equal(storySeat(7), 7);
  for (const bad of ["0", "-1", "1.5", "abc", "123456", "", null, undefined]) assert.equal(storySeat(bad), undefined);
  assert.equal(storySpotLabel("Riya", 12), "Spot #12 · Riya");
  assert.equal(storySpotLabel(undefined, 12), "Spot #12");
  assert.equal(storySpotLabel("Riya"), "Riya is in");
  assert.equal(storySpotLabel(), undefined);
});

test("the date line drops the hour's leading zero and respects open-ended sessions", () => {
  assert.equal(storyTime("06:00 AM"), "6:00 AM");
  assert.equal(storyTime("12:30 PM"), "12:30 PM");
  assert.equal(storyWhen(sample()), "Sun, 6 Dec · 4:00 PM onwards");
  assert.equal(storyWhen(sample({ openEnded: false })), "Sun, 6 Dec · 4:00 PM – 6:00 PM");
});

test("long titles shrink, then are cut to fit", () => {
  assert.equal(storyTitle("Sunday Run").size, 112);
  const long = storyTitle("The Great Greater Noida Half Marathon and Community Breakfast Social, With Live Music and Stretching");
  assert.ok(long.size < 70);
  assert.ok([...long.text].length <= 90 && long.text.endsWith("…"));
  assert.ok(storyTitle("Supercalifragilisticexpialidocious-Bootcamp").size * 0.6 * 43 <= 920 || storyTitle("Supercalifragilisticexpialidocious-Bootcamp").size === 48);
});

test("the story link carries only the cleaned name and seat", () => {
  assert.equal(storyPath("sunday-social-run", { name: "Riya Sharma", seat: 12 }), "/event/sunday-social-run/story?name=Riya&seat=12");
  assert.equal(storyPath("sunday-social-run", { name: "🎉", seat: 0 }), "/event/sunday-social-run/story");
});

test("the story route draws a 1080×1920 PNG for an event, with or without a banner, and 404s an unknown slug", async () => {
  const events: Record<string, Event> = {
    "sunday-social-run": sample({ coverImageUrl: "/images/landing/running.webp" }),
    "no-banner": sample({ slug: "no-banner", title: "The Great Greater Noida Half Marathon and Community Breakfast Social With Live Music", category: "cycling", openEnded: false }),
    "missing-banner": sample({ slug: "missing-banner", imageUrl: "/images/landing/absent.webp" }),
  };
  const find = async (slug: string) => events[slug];
  for (const slug of Object.keys(events)) {
    const response = await storyResponse(new Request(`${ORIGIN}/event/${slug}/story${slug === "missing-banner" ? "" : "?name=Riya%20Sharma&seat=12"}`), slug, find, ORIGIN);
    assert.equal(response.status, 200, slug);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.match(response.headers.get("cache-control") ?? "", /^public, max-age=\d+/);
    const png = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...png.slice(1, 4)], [0x50, 0x4e, 0x47]);
    const view = new DataView(png.buffer);
    assert.deepEqual([view.getUint32(16), view.getUint32(20)], [1080, 1920]);
    if (process.env.STORY_SAMPLE_DIR) await writeFile(join(process.env.STORY_SAMPLE_DIR, `${slug}.png`), png);
  }
  assert.deepEqual(fetched.filter(url => !url.startsWith(ORIGIN)), []);
  for (const slug of ["unknown-event", "../etc", "UPPER"]) {
    const response = await storyResponse(new Request(`${ORIGIN}/event/${slug}/story`), slug, find, ORIGIN);
    assert.equal(response.status, 404, slug);
  }
});
