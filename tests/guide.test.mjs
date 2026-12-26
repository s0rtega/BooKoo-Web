// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { pourSteps, cuesFromPlan, scaleRecipe, steadyWeight, doseAdvice, withHolds, planFromSteps,
  spokenNumber, withEditedPlan, lastActionAt, TareKeeper } from "../guide.js";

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

import { PourGuide, paceTone } from "../guide.js";

test("guided pour: steps advance on held weight, wait with a countdown, stop tone before the target", () => {
  const g = new PourGuide("0:10=50,0:40=120", { lead: 6 });
  let r = g.update(0, 0); assert.equal(r.phase, "pour"); assert.equal(r.step.to, 50); assert.deepEqual(r.events, []);
  r = g.update(5, 45); assert.deepEqual(r.events, ["stop"]); assert.equal(Math.round(r.toGo), 5);
  r = g.update(6, 50); assert.equal(r.phase, "pour"); // reached, not held yet
  r = g.update(6.6, 50.2); assert.equal(r.phase, "wait"); assert.equal(Math.round(r.nextIn), 3);
  r = g.update(7.5, 50.2); assert.deepEqual(r.events, ["tick"]);
  r = g.update(10, 51); assert.deepEqual(r.events, ["go"]); assert.equal(r.phase, "pour");
  g.update(11, 52); // a swirl spike to 125 for 0.2 s doesn't finish the step
  r = g.update(20, 125); r = g.update(20.2, 100); assert.equal(r.phase, "pour"); assert.equal(r.step.to, 120);
  g.update(30, 120); r = g.update(30.6, 120); assert.equal(r.phase, "done");
});

test("pace tones only after 2 s outside the band, at most every 4.5 s, and never when on pace", () => {
  const m = {};
  assert.equal(paceTone(0, 8, 5, m), null);
  assert.equal(paceTone(1, 8, 5, m), null);
  assert.equal(paceTone(2.1, 8, 5, m), "fast");
  assert.equal(paceTone(3, 8, 5, m), null);
  assert.equal(paceTone(6.7, 8, 5, m), "fast");
  assert.equal(paceTone(7, 5, 5, m), null);
  assert.equal(paceTone(7.5, 2, 5, m), null);
  assert.equal(paceTone(9.6, 2, 5, m), null); // 2 s out, but a tone 2.9 s ago
  assert.equal(paceTone(11.3, 2, 5, m), "slow");
  assert.equal(paceTone(12, 0.2, 5, m), null);
});

test("withHolds: pours start at the recipe's cues, not at the previous checkpoint", () => {
  const cues = [{ at: "0:00", say: "Bloom" }, { at: "0:45", say: "Pour to 120" }, { at: "1:00", say: "Get the other kettle" }, { at: "1:10", say: "Water to 180" }];
  const h = withHolds("0:10=50,0:55=120,1:40=180", cues);
  assert.equal(h, "0:10=50,0:45=50,0:55=120,1:10=120,1:40=180");
  assert.deepEqual(pourSteps(h).map((s) => s.startAt), [0, 45, 70]);
  assert.equal(withHolds("0:45=45,1:15=120", []), "0:45=45,1:15=120");
});

test("planFromSteps: flat while waiting, a ramp across each pour window", () => {
  const steps = [{ start: "0:00", end: "0:10", toG: 45 }, { start: "0:45", end: "1:00", toG: 120 }, { start: "1:15", end: "1:27", toG: 180 }];
  assert.equal(planFromSteps(steps), "0:10=45,0:45=45,1:00=120,1:15=120,1:27=180");
  assert.deepEqual(pourSteps(planFromSteps(steps)).map((s) => [s.startAt, s.endBy, s.to]), [[0, 10, 45], [45, 60, 120], [75, 87, 180]]);
});

test("an overshoot past a target is still that pour: the guide waits, it doesn't jump to the next step", () => {
  // 4th pour to 230 g overshot to 238 g (brew 2026-12-06): the screen said "POUR to 300" during the wait
  const g = new PourGuide("1:45=180,1:55=230,2:15=230,2:30=300");
  g.update(100, 180); g.update(105, 180.5); g.update(110, 210);
  let r = g.update(113, 229); r = g.update(113.6, 231); // held at the target: step done
  for (const [t, w] of [[114, 233], [114.5, 236], [115, 238.1]]) { r = g.update(t, w); assert.equal(r.phase, "wait", `${t}s ${w}g`); }
  for (let t = 115.2; t < 130; t += 0.5) { r = g.update(t, 238.1); assert.equal(r.phase, "wait"); assert.deepEqual(r.events.filter((e) => e === "go"), []); }
  r = g.update(131, 242); assert.equal(r.phase, "pour"); assert.equal(r.step.to, 300); // starting early, after it settled: guided
});

test("pouring on past the target says stop, it doesn't ask for the next pour", () => {
  const g = new PourGuide("0:10=45,0:45=45,1:00=120,1:15=120,1:27=180");
  let r, stops = 0;
  for (let t = 0; t <= 74; t += 0.1) {
    const w = t < 10 ? t * 4.5 : t < 45 ? 45 : t < 60 ? 45 + (t - 45) / 15 * 95 : 140; // 120 g target, 140 g poured
    r = g.update(t, w);
    if (t > 57.6 && t < 60) { assert.equal(r.phase, "wait"); if (w > 126) assert.equal(r.flowing, true); }
    if (t > 57.6) stops += r.events.filter((e) => e === "stop").length;
  }
  assert.equal(stops, 1);
  assert.equal(r.phase, "wait"); assert.equal(r.flowing, false); assert.equal(Math.round(r.over), 20);
  r = g.update(75.1, 140); assert.equal(r.phase, "pour"); assert.equal(Math.round(r.toGo), 40);
});

test("stopping a little short moves on after 3 s; a slow pour or a big shortfall doesn't", () => {
  const plan = "0:10=45,0:45=45,1:00=120";
  const run = (f, until) => { const g = new PourGuide(plan); let r; for (let t = 0; t <= until; t += 0.1) r = g.update(t, f(t)); return r; };
  let r = run((t) => Math.min(43, t * 5), 14); assert.equal(r.phase, "wait"); assert.equal(r.step.to, 120);
  r = run((t) => Math.min(30, t * 5), 20); assert.equal(r.phase, "pour"); assert.equal(r.step.to, 45); // 15 g short: still pour
  r = run((t) => Math.min(30, t * 5), 46); assert.equal(r.step.to, 120); // but not once the next pour is due
  r = run((t) => t * 0.4, 100); assert.equal(r.step.to, 45); // 0.4 g/s is slow, not stopped
  r = run((t) => (t < 10 ? t * 4.5 : t < 45 ? 45 : Math.min(117, 45 + (t - 45) * 5)), 70); assert.equal(r.phase, "done");
});

test("spoken numbers", () => {
  for (const [w, n] of [["one twenty", 120], ["two hundred ten", 210], ["forty five", 45], ["three hundred", 300], ["one fifty five", 155], ["fifteen", 15], ["240", 240]]) assert.equal(spokenNumber(w), n, w);
  assert.ok(Number.isNaN(spokenNumber("pour")));
});

test("scaling keeps valve, swirl and kettle cues and changes only the weights in them", () => {
  const r = { name: "Hybrid", dripper: "switch", doseG: 20, plan: "0:10=40,0:56=120,2:30=300", cues: [
    { at: "0:00", say: "Valve closed, bloom to forty" }, { at: "0:38", say: "Open the valve" },
    { at: "0:40", say: "Spiral, one twenty by one twenty" }, { at: "1:47", say: "Cool the kettle to seventy" },
    { at: "2:08", say: "Close the valve, cooler water to three hundred" }, { at: "2:45", say: "Open the valve" },
    { at: "3:30", say: "Add one hundred grams to the server" }] };
  assert.deepEqual(scaleRecipe(r, 10).recipe.cues.map((c) => c.say), ["Valve closed, bloom to 20", "Open the valve",
    "Spiral, 60 by one twenty", "Cool the kettle to seventy", "Close the valve, cooler water to 150", "Open the valve", "Add 50 grams to the server"]);
});

test("editing the plan moves the pour windows and cues with it", () => {
  const r = { plan: "0:10=45,1:00=120", steps: [{ start: "0:00", end: "0:10", toG: 45, where: "spiral" }, { start: "0:45", end: "1:00", toG: 120 }],
    cues: [{ at: "0:45", say: "Pour to one twenty" }] };
  assert.deepEqual(withEditedPlan(r, r.plan), r);
  const e = withEditedPlan(r, "0:10=50,1:05=150");
  assert.equal(planFromSteps(e.steps), "0:10=50,0:45=50,1:05=150");
  assert.equal(e.steps[0].where, "spiral"); assert.equal(e.cues[0].say, "Pour to 150");
  const more = withEditedPlan({ ...r, cues: [...r.cues, { at: "1:10", say: "Close the valve" }] }, "0:10=50,1:05=150,1:30=200");
  assert.equal(more.steps, undefined); assert.deepEqual(more.cues.map((c) => c.say), ["Close the valve"]);
});

test("a tare during the brew keeps the water already poured", () => {
  const k = new TareKeeper();
  assert.equal(k.reading(0, 45), 45);
  k.tapped(100, 45);
  assert.equal(k.reading(200, 45.5), 45.5); // still pouring until the scale obeys
  assert.equal(k.reading(300, 0), 45.5);
  assert.equal(k.reading(400, 10), 55.5);
  k.tapped(5000, 10); assert.equal(k.reading(5100, 0.1), 45.5 + 10.1);
  const lost = new TareKeeper(); lost.tapped(0, 45); lost.reading(3100, 45); assert.equal(lost.reading(9000, 0), 0); // the scale never obeyed
});

test("the last valve move or swirl, so lifting the dripper before it isn't the end", () => {
  assert.equal(lastActionAt([{ at: "1:45", say: "Gentle swirl" }, { at: "2:00", say: "Open the valve" }, { at: "3:00", say: "Finish. Close the valve if it still drips" }]), 120);
  assert.equal(lastActionAt([{ at: "0:45", say: "Pour to 120" }]), null);
});
