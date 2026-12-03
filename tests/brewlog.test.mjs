// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseBrew, brewSummary, findLift } from "../analysis.js";
import { sensoryWords, diffBrews, experimentWarnings, nextValue, experimentRows, parseValues, resummarise } from "../brewlog.js";
import { historyEntry } from "../coach.js";

const PLAN = "0:45=45,1:15=120,1:45=180,2:15=230,3:30=300";
// the default recipe at 5 Hz from t=3 s; after `liftAt` the dripper (110 g) + coffee (20 g) + 42 g of water come off
function brew({ liftAt = null, until = 260, swirlAt = null } = {}) {
  const pours = [[0, 10, 45], [45, 60, 120], [75, 90, 180], [105, 118, 230], [135, 190, 300]];
  const pts = [];
  for (let i = 0; i <= until * 5; i++) {
    const t = i / 5; let g = 0, last = 0;
    for (const [a, b, e] of pours) { if (t >= b) { g = e; last = e; } else if (t >= a) { g = last + (e - last) * (t - a) / (b - a); break; } else break; }
    if (liftAt != null && t >= liftAt) g -= 172;
    if (swirlAt != null && t >= swirlAt && t < swirlAt + 1.2) g -= 150; // lifted for a moment to swirl
    pts.push({ t: t + 3, g });
  }
  return pts;
}

test("lifting the dripper ends the brew: drink, retained water and drawdown", () => {
  const a = analyseBrew(brew({ liftAt: 225 }), { dose: 20, planText: PLAN, dripperG: 110 });
  assert.ok(a.lift, "lift found");
  assert.ok(Math.abs(a.lift.t - 225) < 0.5, `lift at ${a.lift.t}`);
  assert.ok(Math.abs(a.final - 300) < 0.5, "the final weight ignores the lift");
  assert.ok(Math.abs(a.drink - 258) < 1, `drink ${a.drink}`);
  assert.ok(Math.abs(a.retained - 42) < 1, `retained ${a.retained}`);
  assert.equal(a.endSource, "lift");
  assert.ok(Math.abs(a.drawdown - 35) < 1, `drawdown ${a.drawdown}`);
  const s = brewSummary(a);
  assert.match(s.totalTime, /^3:4[45]$/);
  assert.equal(s.retainedPerGramCoffee, 2.1);
  assert.equal(a.pours.length, 5, "the lift doesn't add or break pours");
});

test("a tapped Bed dry beats the lift time; no dripper weight means no drink weight", () => {
  const a = analyseBrew(brew({ liftAt: 240 }), { dose: 20, planText: PLAN, dryAt: 3 + 220 });
  assert.equal(a.endSource, "tapped");
  assert.ok(Math.abs(a.totalTime - 220) < 0.3);
  assert.ok(Math.abs(a.drawdown - 30) < 1);
  assert.equal(a.drink, null);
  const typed = analyseBrew(brew({ liftAt: 240 }), { dose: 20, drinkG: 255 });
  assert.equal(typed.drink, 255);
  assert.ok(Math.abs(typed.retained - 45) < 1);
});

test("a quick lift to swirl is not the end, and no lift means no drawdown", () => {
  const pts = brew({ swirlAt: 100 });
  assert.equal(findLift(pts), null);
  const a = analyseBrew(pts, { dose: 20, planText: PLAN });
  assert.equal(a.lift, null);
  assert.equal(a.drawdown, null);
  assert.equal(a.pours.length, 5);
});

test("tasting form becomes words; values parse", () => {
  assert.deepEqual(sensoryWords({ strength: -1, balance: 0, sweetness: 4, cooled: 1 }),
    { strength: "weak", balance: "balanced", sweetness: "sweet", cooled: "got better" });
  assert.deepEqual(parseValues(" 7.0, 7.3;7.6, 7.3 "), ["7.0", "7.3", "7.6"]);
});

const B = (id, taste, extra = {}) => ({ id, date: id, dose: 20, plan: PLAN, targetRate: 5, taste, ...extra });

test("changes since the last brew, and experiment warnings", () => {
  const prev = B("2026-12-01", { coffee: "Guji", grind: "7.3", waterC: 93 });
  const cur = B("2026-12-02", { coffee: "guji", grind: "7.0", waterC: 95 });
  assert.deepEqual(diffBrews(prev, cur).map((c) => c.key), ["grind", "waterC"]);
  assert.deepEqual(diffBrews(prev, B("x", { coffee: "Guji", grind: "", waterC: 93 })), [], "blank fields don't count");
  const exp = { id: "e1", variable: "grind", values: ["7.0", "7.3"] };
  assert.deepEqual(experimentWarnings(exp, prev, cur).map((c) => c.key), ["waterC"]);
  assert.deepEqual(experimentWarnings({ ...exp, variable: "waterC" }, prev, cur).map((c) => c.key), ["grind"]);
});

test("experiment: next value and the results table", () => {
  const exp = { id: "e1", variable: "grind", values: ["7.0", "7.3", "7.6"] };
  const x = (v) => ({ id: "e1", variable: "grind", value: v });
  const h = [
    B("3", { rating: 8, sensory: { sweetness: 4, strength: 0, balance: 0 } }, { experiment: x("7.3"), summary: { drawdownS: 30, totalTime: "3:50" } }),
    B("2", { rating: 6, sensory: { sweetness: 2, strength: -1, balance: -1 } }, { experiment: x("7.0"), summary: { drawdownS: 12 } }),
    B("1", { rating: 7 }, { experiment: { id: "other", value: "7.6" } }),
  ];
  assert.equal(nextValue(exp, h), "7.6");
  assert.equal(nextValue(exp, []), "7.0");
  const rows = experimentRows(exp, h);
  assert.deepEqual(rows.map((r) => [r.value, r.brews, r.rating]), [["7.0", 1, 6], ["7.3", 1, 8], ["7.6", 0, null]]);
  assert.equal(rows[1].totalTimeS, 230);
  assert.equal(rows[1].drawdownS, 30);
});

test("a stored brew can be re-summarised with a typed drink weight, and history carries the new fields", () => {
  const pts = brew({ liftAt: 225 });
  const stored = { dose: 20, plan: PLAN, dryAt: null, dripperG: null, points: pts.map((p) => ({ time: p.t, weight: p.g })),
    taste: { rating: 7, drinkG: 256, sensory: { strength: 1 }, tags: ["berry"] }, experiment: { variable: "grind", value: "7.3" } };
  stored.summary = resummarise(stored);
  assert.equal(stored.summary.drinkG, 256);
  assert.equal(stored.summary.retainedG, 44);
  const h = historyEntry(stored);
  assert.deepEqual(h.sensory, { strength: "strong" });
  assert.ok(Math.abs(h.drawdownS - 35) < 0.5);
  assert.equal(h.experiment, "grind = 7.3");
});
