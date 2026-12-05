// Run: npm test. Two real brews from 2026-12-05 (weight points only); expected values from PouroverCoach's brew_curve.py.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyseBrew, brewSummary, despike, findWaterStart } from "../analysis.js";

const load = (n) => {
  const r = JSON.parse(readFileSync(new URL(`./fixtures/brew-2026-12-05-${n}.json`, import.meta.url)));
  return brewSummary(analyseBrew(r.points.map((p) => ({ t: p.time, g: p.weight })),
    { dose: r.dose, planText: r.plan, targetRate: r.targetRate, dryAt: r.dryAt, dripperG: r.dripperG }));
};

test("brew 1: a kettle bump during the bloom isn't counted as water", () => {
  const s = load("01");
  assert.ok(s.bloom.grams >= 45 && s.bloom.grams <= 48, `bloom ${s.bloom.grams}`);
  assert.equal(s.pours.length, 5);
  assert.equal(s.lastPourEnd, "2:03");
  assert.equal(s.totalTime, "2:56");
  assert.ok(s.quality.spikesRemoved > 0);
  assert.equal(s.quality.baselineSubtracted, false);
});

test("brew 2: set-up before the water (coffee after tare, dripper lifted) is cut and the dose subtracted", () => {
  const s = load("02");
  assert.equal(s.quality.baselineG, 20);
  assert.ok(Math.abs(s.quality.setupS - 17.3) < 0.5);
  assert.ok(Math.abs(s.finalWeightG - 281) < 1, `final ${s.finalWeightG}`);
  assert.equal(s.ratio, "1:14.0");
  assert.equal(s.pours.length, 5);
  for (const p of s.pours.slice(1)) assert.ok(p.avgRateGs >= 4.5 && p.avgRateGs <= 6.5, `rate ${p.avgRateGs}`);
  assert.equal(s.totalTime, "2:33");
  assert.ok(Math.abs(s.drawdownS - 28) < 1.5, `drawdown ${s.drawdownS}`);
  assert.equal(s.analysisVersion, 2);
});

test("despike: a 0.3 s jump is replaced, a real pour is kept", () => {
  const pts = [];
  for (let i = 0; i <= 50; i++) pts.push({ t: i / 10, g: 23 });
  pts[20].g = 39; pts[21].g = 67; pts[22].g = 58; pts[23].g = 28;
  assert.equal(despike(pts), 3); // 39, 67, 58; 28 is within 6 g of its neighbours
  assert.ok(pts.every((p) => Math.abs(p.g - 23) <= 5));
  const pour = Array.from({ length: 60 }, (_, i) => ({ t: i / 10, g: i < 10 ? 0 : (i - 10) * 0.6 }));
  assert.equal(despike(pour), 0);
});

test("findWaterStart: coffee dropped in and a lift are not the first water", () => {
  const pts = [];
  let t = 0;
  const add = (g, s) => { for (const end = t + s; t < end; t += 0.1) pts.push({ t, g: typeof g === "function" ? g(t) : g }); };
  add((x) => Math.min(20, x * 40), 1); add(20, 5); add(-405, 3); add(20, 6);
  const t0 = t; add((x) => 20 + (x - t0) * 6, 8);
  const r = findWaterStart(pts);
  assert.ok(r, "found");
  assert.equal(r.baseline, 20);
  assert.ok(Math.abs(pts[r.index].t - t0) < 0.3);
  assert.equal(findWaterStart(Array.from({ length: 80 }, (_, i) => ({ t: i / 10, g: i < 5 ? 0 : (i - 5) * 0.5 }))), null);
});
