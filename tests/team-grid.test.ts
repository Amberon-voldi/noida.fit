import assert from "node:assert/strict";
import { test } from "node:test";
import { teamGrid } from "../lib/ticket-tiers";

const tiers = [
  { id: "avgen1", name: "Team Avengers · General", price: 299 },
  { id: "avprm1", name: "Team Avengers · Premium", price: 649 },
  { id: "domgen", name: "Team Doom · General", price: 299 },
  { id: "domprm", name: "Team Doom · Premium", price: 649 },
];

test("team ticket types become a side and a pass", () => {
  const grid = teamGrid(tiers)!;
  assert.deepEqual(grid.sides, ["Avengers", "Doom"]);
  assert.deepEqual(grid.passes, ["General", "Premium"]);
  assert.equal(grid.find("Doom", "Premium")?.id, "domprm");
  assert.equal(grid.sideOf("avprm1"), "Avengers");
  assert.equal(grid.passOf("domgen"), "General");
});

test("ordinary or incomplete ticket types keep the plain list", () => {
  assert.equal(teamGrid([{ id: "gen299", name: "General", price: 299 }, { id: "prm649", name: "Premium", price: 649 }]), null);
  assert.equal(teamGrid(tiers.slice(0, 3)), null);
  assert.equal(teamGrid([tiers[0], tiers[1]]), null);
});
