// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { rates, scoreSteady, StopDrill, scoreStops, scorePulses, practiceStats } from "../practice.js";

const pour = (rate, s, wobble = 0) => {
  const pts = []; let g = 0;
  for (let i = 0; i <= s * 10; i++) { const t = i / 10; pts.push({ t, g }); g += (rate + (wobble && (Math.floor(t) % 2 ? wobble : -wobble))) / 10; }
  return pts;
};

test("pour rate from weight over 1 s", () => {
  const r = rates(pour(5, 5));
  assert.equal(r[0], null);
  assert.ok(Math.abs(r.at(-1) - 5) < 0.01);
});

test("steady stream: on target scores 100, surging pours lose points and get a tip", () => {
  assert.equal(scoreSteady(pour(5, 30), 5).score, 100);
  const surge = scoreSteady(pour(5, 30, 2), 5);
  assert.ok(surge.score < 60, surge.score); assert.match(surge.tip, /surges/);
  assert.match(scoreSteady(pour(7, 30), 5).tip, /too fast/);
  assert.equal(scoreSteady(pour(5, 1), 5), null);
});

test("stop on the number: each stop is recorded once the reading settles", () => {
  const d = new StopDrill([60, 120]);
  let r;
  for (let t = 0; t < 12; t += 0.1) r = d.update(t, Math.min(61.2, t * 6));        // pour to 61.2 and hold
  assert.deepEqual(r.stops, [{ target: 60, settled: 61.2, err: 1.2 }]);
  assert.equal(r.target, 120);
  for (let t = 12; t < 30; t += 0.1) r = d.update(t, Math.min(119.5, 61.2 + (t - 12) * 6));
  assert.equal(r.done, true); assert.equal(r.stops[1].err, -0.5);
  const s = scoreStops(r.stops);
  assert.equal(s.score, 83); assert.equal(s.avgErr, 0.9);
});

test("pulse rhythm: timing and landing of each pulse", () => {
  const pts = []; // pulses start 1 s late and land 2 g over
  for (let t = 0; t < 80; t += 0.1) {
    const k = Math.floor(t / 20), into = t - k * 20 - 1;
    pts.push({ t, g: k * 52 + Math.max(0, Math.min(52, into * 6)) });
  }
  const s = scorePulses(pts);
  assert.equal(s.pulses.length, 4);
  assert.deepEqual(s.pulses.map((p) => [p.delay, p.err]), [[1.3, 2], [1.3, 2], [1.3, 2], [1.3, 2]]);
  assert.equal(s.score, 61);
});

test("practice stats: best, last, trend", () => {
  const runs = [90, 85, 80, 80, 75, 70, 60, 60, 60, 50].map((score, i) => ({ drill: "steady", score, date: String(10 - i) }));
  assert.deepEqual(practiceStats(runs, "steady"), { runs: 10, best: 90, last: 90, avg5: 82, trend: 22 });
  assert.equal(practiceStats(runs, "stop"), null);
});

test("stop on the number: overshooting past the next mark doesn't count as the next stop", () => {
  const d = new StopDrill([60, 120]);
  let r;
  for (let t = 0; t < 30; t += 0.1) r = d.update(t, Math.min(121, t * 6)); // one pour straight to 121
  assert.deepEqual(r.stops.map((x) => x.target), [60]);
  assert.equal(r.stops[0].err, 61);
});
