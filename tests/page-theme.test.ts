import assert from "node:assert/strict";
import { test } from "node:test";
import { pageThemeFor } from "../lib/burst-theme";

test("a Doomverse event gets the doom page theme, by tag or title; others keep the standard page", () => {
  assert.equal(pageThemeFor({ title: "Doomverse Fit Fest: Avengers vs Doom" }), "doom");
  assert.equal(pageThemeFor({ title: "Sunday 5K", tags: ["Theme-Doom"] }), "doom");
  assert.equal(pageThemeFor({ title: "Doomsday run" }), "doom");
  assert.equal(pageThemeFor({ title: "Sundowner Rave", tags: ["theme-rave"] }), null);
  assert.equal(pageThemeFor({}), null);
});
