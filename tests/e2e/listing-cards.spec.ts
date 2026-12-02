import { test, expect, type Page } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Render the real event, community and place cards with production base CSS and synthetic
// listings, then hit-test them: a tap anywhere on a card opens its listing, except on the
// card's own controls (the host club link and Save).
let fixtureScript: string;
let stylesheet: string;
test.beforeAll(async () => {
  const cssDirectory = join(process.cwd(), ".next/static/chunks");
  const productionCss = readdirSync(cssDirectory).filter(file => file.endsWith(".css")).sort()
    .map(file => readFileSync(join(cssDirectory, file), "utf8")).join("\n");
  const result = await build({
    stdin: {
      contents: `import React from "react";
        import { createRoot } from "react-dom/client";
        import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
        import { EventCard } from "./components/cards/EventCard";
        import { CommunityCard } from "./components/cards/CommunityCard";
        import { PlaceCard } from "./components/cards/PlaceCard";
        const noop = () => {};
        const router = { push: noop, replace: noop, refresh: noop, prefetch: noop, back: noop, forward: noop };
        const cards = { EventCard, CommunityCard, PlaceCard };
        const root = createRoot(document.getElementById("cards"));
        window.renderCards = (list) => root.render(React.createElement(AppRouterContext.Provider, { value: router },
          React.createElement("div", { style: { display: "grid", gap: "16px", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" } },
            list.map(([name, props], index) => React.createElement(cards[name], { key: index, ...props })))));`,
      loader: "tsx", resolveDir: process.cwd(),
    },
    bundle: true, write: false, outfile: "listing-cards-fixture.js", platform: "browser", format: "iife",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_SITE_URL": '"https://noida.fit"' },
  });
  fixtureScript = result.outputFiles.find(file => file.path.endsWith(".js"))!.text;
  stylesheet = `${productionCss}\n${result.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? ""}`;
});

const event = { id: "synthetic-event", slug: "synthetic-event", title: "Synthetic session", category: "running", date: "2026-10-07", startTime: "06:00 AM", endTime: "07:00 AM", price: "FREE", communitySlug: "synthetic-club", communityName: "Synthetic club", venueSlug: "synthetic-venue", venueName: "Synthetic venue", sector: "Sector 1", description: "", featured: false, attendeesCount: 0 };
const community = { id: "synthetic-club", slug: "synthetic-club", name: "Synthetic club", category: "running", tagline: "", description: "", meetingDays: ["Monday", "Saturday"], baseLocation: "Sector 1", membersCount: 0, verified: true, featured: false, captains: [], socialLinks: {} };
const place = { id: "synthetic-place", slug: "synthetic-place", name: "Synthetic venue", category: "park", sector: "Sector 1", address: "", coordinates: { lat: 0, lng: 0 }, amenities: ["Track"], description: "", activeCommunitiesCount: 0, publicHours: "6 AM–8 PM" };

async function mount(page: Page, width: number) {
  await page.setViewportSize({ width, height: 1600 });
  const html = `<!doctype html><meta name="viewport" content="width=device-width"><style>${stylesheet}</style><main style="padding:16px"><div id="cards"></div></main>`;
  await page.route("**/*", route => route.request().isNavigationRequest() ? route.fulfill({ status: 200, contentType: "text/html", body: html }) : route.abort());
  await page.goto("https://fixture.invalid/cards");
  await page.addScriptTag({ content: fixtureScript });
  await page.evaluate(list => (window as unknown as { renderCards: (list: unknown) => void }).renderCards(list), [
    ["EventCard", { event }], ["EventCard", { event, compact: true }],
    ["CommunityCard", { community }], ["CommunityCard", { community, compact: true }],
    ["PlaceCard", { place }], ["PlaceCard", { place, compact: true }],
    ["PlaceCard", { place: { ...place, logoUrl: "/images/logo.png" } }],
  ]);
  await expect(page.locator("article")).toHaveCount(7);
}

/** What a tap at (x, y) lands on: the nearest link's href, or a button's name. */
const hit = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const node = document.elementFromPoint(x, y);
  const button = node?.closest("button");
  if (button) return `button:${button.getAttribute("aria-label")}`;
  return node?.closest("a")?.getAttribute("href") ?? `none:${node?.className}`;
}, [x, y]);

for (const width of [360, 1024]) {
  test(`A tap anywhere on a listing card opens it, outside its own controls, at ${width}px`, async ({ page }) => {
    await mount(page, width);
    const expected = ["/event/synthetic-event", "/event/synthetic-event", "/community/synthetic-club", "/community/synthetic-club", "/place/synthetic-place", "/place/synthetic-place", "/place/synthetic-place"];
    for (const [index, href] of expected.entries()) {
      const card = page.locator("article").nth(index);
      await card.scrollIntoViewIfNeeded();
      const box = (await card.boundingBox())!;
      const points: [string, number, number][] = [
        ["top left", box.x + 8, box.y + 8],
        ["top right", box.x + box.width - 8, box.y + 8],
        ["photo centre", box.x + box.width / 2, box.y + box.height * .35],
        ["bottom left", box.x + 8, box.y + box.height - 8],
        ["bottom right", box.x + box.width - 8, box.y + box.height - 8],
      ];
      for (const [label, x, y] of points) expect(await hit(page, x, y), `card ${index} ${label}`).toBe(href);
      // Overlaid chips and text are part of the card, not dead spots.
      for (const selector of [".listing-eyebrow", ".listing-poster-top > *:first-child"]) {
        const part = (await card.locator(selector).first().boundingBox())!;
        expect(await hit(page, part.x + part.width / 2, part.y + part.height / 2), `card ${index} ${selector}`).toBe(href);
      }
    }
    // A venue's own logo sits on its card, as a club's crest does.
    await expect(page.locator("article").nth(6).locator(".listing-crest img")).toHaveCount(1);
    await expect(page.locator("article").nth(4).locator(".listing-crest")).toHaveCount(0);
    // An event card's host club link and Save button keep their own taps.
    const regularEvent = page.locator("article").first();
    await regularEvent.scrollIntoViewIfNeeded();
    const club = (await regularEvent.getByRole("link", { name: /Synthetic club/ }).boundingBox())!;
    expect(await hit(page, club.x + club.width / 2, club.y + club.height / 2)).toBe("/community/synthetic-club");
    const save = (await regularEvent.locator("button").boundingBox())!;
    expect(await hit(page, save.x + save.width / 2, save.y + save.height / 2)).toMatch(/^button:(Save|Saved) event$/);
  });
}
