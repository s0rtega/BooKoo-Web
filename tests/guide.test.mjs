// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { pourSteps, cuesFromPlan, scaleRecipe, steadyWeight, doseAdvice } from "../guide.js";

test("pour steps: each pour starts when the previous point's time is reached; flat stretches are waits", () => {
  assert.deepEqual(pourSteps("0:10=30,0:30=30,1:13=250").map((s) => [s.from, s.to, s.startAt, s.endBy]), [[0, 30, 0, 10], [30, 250, 30, 73]]);
  assert.deepEqual(cuesFromPlan("0:10=50,0:40=100"), [{ at: "0:00", say: "Bloom, pour to 50" }, { at: "0:10", say: "Pour to 100" }]);
});

test("scaling a 15.5 g recipe to 20 g keeps times, scales grams, regenerates cues and warns about the bed", () => {
  const medina = { name: "Medina", dripper: "origami", doseG: 15.5, plan: "0:10=50,0:40=100,1:10=150,1:40=200,2:10=250", pourRateGs: 5,
    cues: [{ at: "0:00", say: "Pour fifty" }], notes: "Five pours.", source: "WBrC 2023" };
  const { recipe, warnings } = scaleRecipe(medina, 20);
  assert.equal(recipe.plan, "0:10=65,0:40=130,1:10=195,1:40=260,2:10=323");
  assert.equal(recipe.doseG, 20);
  assert.equal(recipe.pourRateGs, 6.5);
  assert.equal(recipe.name, "Medina · 20 g (adapted)");
  assert.equal(recipe.cues[1].say, "Pour to 130");
  assert.match(recipe.notes, /^Adapted from 15.5 g to 20 g.*coarser/);
  assert.match(recipe.notes, /Five pours\.$/);
  assert.equal(recipe.id, null);
  assert.equal(recipe.grindAdjust, 0.3);
  assert.deepEqual(warnings, []);
  assert.equal(scaleRecipe(recipe, 15.5).recipe.name, "Medina · 15.5 g (adapted)");
});

test("scaling warns when the pour gets too fast or the dose is unusual", () => {
  const wang = { name: "Wang", dripper: "v60", doseG: 15, plan: "0:10=30,0:30=30,1:13=250" };
  assert.match(scaleRecipe(wang, 30).warnings.join(" "), /too fast/);
  assert.match(scaleRecipe(wang, 30).warnings.join(" "), /outside what this dripper/);
  assert.throws(() => scaleRecipe({ ...wang, doseG: null }, 20), /no dose/);
});

test("the dose reading counts once it's steady for 1.5 s", () => {
  const s = (g, n = 20) => Array.from({ length: n }, (_, i) => ({ at: i * 100, g: g + (i % 2 ? 0.05 : 0) }));
  assert.equal(steadyWeight(s(20.3)), 20.3);
  assert.equal(steadyWeight(s(20.3, 10)), null); // not long enough yet
  assert.equal(steadyWeight([...s(20.3), { at: 2000, g: 21 }]), null); // still moving
  assert.equal(steadyWeight(s(0.2)), null); // nothing on the scale
});

test("dose advice in beans", () => {
  assert.deepEqual(doseAdvice(20.3, 20), { ok: false, text: "0.3 g over: take out about 2 beans." });
  assert.deepEqual(doseAdvice(19.8, 20), { ok: false, text: "0.2 g under: add about 1 bean." });
  assert.equal(doseAdvice(20.05, 20).ok, true);
});
