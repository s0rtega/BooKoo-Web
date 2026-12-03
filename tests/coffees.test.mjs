// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { LABEL_SCHEMA, COFFEE_FIELDS, daysOffRoast, restNote, coffeeStats, coffeeForCoach, mergeLabel, coffeeTitle } from "../coffees.js";
import { TASTING_STEPS, FLAVOUR_GROUPS, TRAINING } from "../tasting.js";
import { SENSORY, FLAVOUR_TAGS } from "../brewlog.js";
import { COACH_SCHEMA, SYSTEM } from "../coach.js";

test("days off roast and the freshness note", () => {
  const now = new Date(2026, 11, 3);
  assert.equal(daysOffRoast("2026-11-20", now), 13);
  assert.equal(daysOffRoast("2026-12-03", now), 0);
  assert.equal(daysOffRoast("20/11/2026", now), null, "only ISO dates count");
  assert.equal(daysOffRoast("2027-01-01", now), null, "a future date is a typo");
  assert.match(restNote(2), /fresh/);
  assert.match(restNote(20), /best window/);
  assert.equal(restNote(null), "");
});

test("the label schema asks for every field and allows nothing else", () => {
  assert.equal(LABEL_SCHEMA.additionalProperties, false);
  assert.deepEqual(new Set(LABEL_SCHEMA.required), new Set(Object.keys(LABEL_SCHEMA.properties)));
  for (const [k] of COFFEE_FIELDS) assert.ok(LABEL_SCHEMA.properties[k], k);
});

test("what Claude read merges into a coffee without wiping what it couldn't see", () => {
  const c = mergeLabel({ id: "c1", status: "sealed", photo: "data:x", roaster: "Old" },
    { roaster: "Torch", name: "Yunnan Catimor Natural", country: "China", region: "Pu'er", process: "Natural", roastDate: "2026-11-20",
      variety: "", altitude: "", farm: "", roastLevel: "", tastingNotes: "plum, cacao", weightG: "250", price: "", otherText: "lot 7", startingPoint: "Try 91 °C" });
  assert.equal(c.roaster, "Torch");
  assert.equal(c.photo, "data:x");
  assert.equal(c.variety, undefined);
  assert.equal(c.startingPoint, "Try 91 °C");
  assert.equal(coffeeTitle(c), "Torch · Yunnan Catimor Natural");
  const forCoach = coffeeForCoach(c, new Date(2026, 11, 3));
  assert.equal(forCoach.daysOffRoast, 13);
  assert.equal(forCoach.photo, undefined, "no photo goes to the coach");
});

test("per-coffee stats: brews, average and best recipe", () => {
  const h = [
    { coffeeId: "c1", date: "2026-12-02T08:00", plan: "P2", dose: 20, taste: { rating: 8, grind: "7.0", waterC: 94 } },
    { coffeeId: "c1", date: "2026-12-01T08:00", plan: "P1", dose: 20, taste: { rating: 6 } },
    { coffeeId: "c2", taste: { rating: 9 } },
    { coffeeId: "c1", date: "2026-11-30T08:00" },
  ];
  const s = coffeeStats({ id: "c1" }, h);
  assert.equal(s.brews, 3);
  assert.equal(s.avgRating, 7);
  assert.deepEqual([s.best.rating, s.best.plan, s.best.grind, s.best.waterC], [8, "P2", "7.0", 94]);
});

test("the guided tasting covers every scale, and the wheel uses the form's tags", () => {
  const shown = new Set(TASTING_STEPS.map((s) => s.show).filter(Boolean));
  for (const sc of SENSORY) assert.ok(shown.has(sc.key), `a step for ${sc.key}`);
  assert.ok(shown.has("tags") && shown.has("rating"));
  const known = new Set([...SENSORY.map((s) => s.key), "tags", "rating"]);
  for (const s of shown) assert.ok(known.has(s), s);
  assert.deepEqual(new Set(FLAVOUR_GROUPS.flatMap((g) => g.tags)), new Set(FLAVOUR_TAGS));
  assert.ok(TRAINING.length >= 5);
});

test("the coach must return a tasting tip and knows the brewer is learning", () => {
  assert.ok(COACH_SCHEMA.required.includes("tastingTip"));
  assert.match(SYSTEM, /learning to taste/);
});
