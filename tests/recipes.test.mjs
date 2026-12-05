// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeRecipe, recipeLink, recipesFromHash, recipeFromCoaching, byDripper, dripperKey, recipeWater } from "../recipes.js";

const BASE = "https://s0rtega.github.io/BooKoo-Web/";
const R = { name: "Sweet light roast", dripper: "V60", plan: "0:45=50,1:15=130,1:45=200,2:30=300", doseG: 20, waterC: 95, grind: "7.1",
  pourRateGs: 5, cues: [{ at: "0:00", say: "Bloom 50, swirl" }, { at: "bad", say: "dropped" }], notes: "Swirl after the bloom." };

test("a recipe link round-trips, accents and all", () => {
  const url = recipeLink({ ...R, name: "Café de Yunnan · 云南" }, BASE);
  assert.ok(url.startsWith(`${BASE}#recipe=`));
  const [r] = recipesFromHash(url.slice(url.indexOf("#")));
  assert.equal(r.name, "Café de Yunnan · 云南");
  assert.equal(r.dripper, "v60");
  assert.equal(r.plan, R.plan);
  assert.deepEqual([r.doseG, r.waterC, r.grind, r.pourRateGs], [20, 95, "7.1", 5]);
  assert.deepEqual(r.cues, [{ at: "0:00", say: "Bloom 50, swirl" }], "an invalid cue time is dropped");
});

test("several recipes in one link, and a damaged link explains itself", () => {
  const url = recipeLink([R, { ...R, name: "Switch hybrid", dripper: "Hario Switch 02" }], BASE);
  const rs = recipesFromHash(url.slice(url.indexOf("#")));
  assert.deepEqual(rs.map((r) => r.dripper), ["v60", "switch"]);
  assert.throws(() => recipesFromHash("#recipe=abc"), /damaged/);
  assert.deepEqual(recipesFromHash("#profile=xyz"), []);
});

test("a link can't smuggle in ids, extra fields or nonsense values", () => {
  const evil = { ...R, id: "x", coffeeId: "c1", __proto__x: 1, script: "<img onerror>", doseG: 5000, waterC: -3, name: "a".repeat(500) };
  const url = recipeLink(evil, BASE);
  const [r] = recipesFromHash(url.slice(url.indexOf("#")));
  assert.notEqual(r.id, "x");
  assert.equal(r.coffeeId, null);
  assert.equal(r.script, undefined);
  assert.equal(r.doseG, null);
  assert.equal(r.waterC, null);
  assert.equal(r.name.length, 80);
  assert.throws(() => normalizeRecipe({ name: "no plan", plan: "lots of water" }), /invalid plan/);
});

test("a plan that would hang the charts is refused, not half-loaded", () => {
  for (const plan of ["0:45=45,1e300=300", "0:45=45,0:50=1e300", "99999999:00=300", "1:1e17=300", "0:45=45,oops,1:30=300"]) {
    assert.throws(() => normalizeRecipe({ name: "x", plan }), /invalid plan/, plan);
    const url = recipeLink({ name: "x", dripper: "v60", plan }, BASE);
    assert.throws(() => recipesFromHash(url.slice(url.indexOf("#"))), /invalid plan/, plan);
  }
  assert.equal(normalizeRecipe({ name: "ok", plan: "0:45=50,3:10=300" }).plan, "0:45=50,3:10=300");
});

test("drippers are recognised from free text, and recipes group by dripper", () => {
  assert.equal(dripperKey("Hario V60 02"), "v60");
  assert.equal(dripperKey("switch"), "switch");
  assert.equal(dripperKey("Kalita Wave 185"), "kalita");
  assert.equal(dripperKey("my grandma's cone"), "other");
  const g = byDripper([normalizeRecipe({ ...R, dripper: "switch" }), normalizeRecipe(R), normalizeRecipe({ ...R, name: "B" })]);
  assert.deepEqual(g.map((x) => [x.key, x.recipes.length]), [["v60", 2], ["switch", 1]]);
  assert.deepEqual(recipeWater(normalizeRecipe(R)), { waterG: 300, ratio: 15, timeS: 150 });
});

test("the coach's next recipe becomes a saved recipe", () => {
  const r = recipeFromCoaching({ oneChange: { change: "Grind 3 clicks finer" }, cues: [{ at: "0:45", say: "Centre pour" }],
    nextRecipe: { plan: "0:45=45,1:15=120,3:30=300", doseG: 20, grind: "7.0", waterC: 94, pourRateGs: 0, notes: "n" } }, { dripper: "v60", coffeeName: "Guji" });
  assert.equal(r.name, "Guji: Grind 3 clicks finer");
  assert.equal(r.pourRateGs, null, "0 means no target");
  assert.equal(r.source, "In-app coach");
  assert.equal(r.cues.length, 1);
});

test("normalizeRecipe keeps valid pour windows and drops bad ones", () => {
  const r = normalizeRecipe({ name: "x", plan: "0:10=45,1:00=120", steps: [
    { start: "0:00", end: "0:10", toG: 45, rateGs: 5, where: "spiral", extra: "dropped" },
    { start: "0:45", end: "0:40", toG: 120 },           // ends before it starts
    { start: "0:45", end: "1:00", toG: 120 },
    { start: "0:50", end: "1:10", toG: 150 },           // overlaps the previous window
  ] });
  assert.deepEqual(r.steps.map((s) => [s.start, s.end, s.toG]), [["0:00", "0:10", 45], ["0:45", "1:00", 120]]);
  assert.equal(r.steps[0].extra, undefined);
  assert.equal(normalizeRecipe({ name: "y", plan: "0:10=45" }).steps, undefined);
});
