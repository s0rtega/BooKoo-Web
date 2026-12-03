// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { thinPoints, compactHistory, TIERS, brewTotal, buildBackup, planRestore, backupDue, MAX_BREWS } from "../storage.js";

const curve = (n) => Array.from({ length: n }, (_, i) => ({ time: i / 10, weight: i, flowRate: 1 }));
const brew = (i, n = 1800) => ({ id: `b${i}`, date: `2026-11-${String(30 - (i % 28)).padStart(2, "0")}T0${i % 10}:00:00Z`, points: curve(n), summary: { finalWeightG: n - 1 } });

test("thinning keeps the first and last point, about one per interval", () => {
  const t = thinPoints(curve(1800), 1);
  assert.equal(t[0].time, 0); assert.equal(t.at(-1).weight, 1799);
  assert.ok(t.length >= 180 && t.length <= 182, t.length);
});

test("the newest brews keep full curves, older thinner, the oldest only a summary", () => {
  const h = Array.from({ length: 600 }, (_, i) => brew(i, 50));
  const c = compactHistory(h, TIERS[1]);
  assert.equal(c.length, MAX_BREWS);
  assert.equal(c[0].points.length, 50);
  assert.ok(c[40].curveThinned && c[40].points.length < 50);
  assert.ok(c[200].curveDropped && c[200].points.length === 0);
  assert.equal(brewTotal(c[200]), 49);
  assert.equal(brewTotal(c[0]), 49);
});

test("a backup has everything but the key, and restoring only adds what's missing", () => {
  const backup = buildBackup({ history: [brew(1), brew(2)], coffees: [{ id: "c1" }], recipes: [{ id: "r1", plan: "0:30=50" }], profile: "V60", practice: [] },
    new Date("2026-12-01T00:00:00Z"));
  assert.equal(JSON.stringify(backup).includes("api"), false);
  const plan = planRestore({ history: [brew(2)], coffees: [], recipes: [], practice: [], profile: "", experiment: null }, JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(plan.added, { brews: 1, coffees: 1, recipes: 1, practice: 0 });
  assert.equal(plan.history.length, 2);
  assert.equal(plan.profile, "V60");
  const mine = planRestore({ history: [], coffees: [], recipes: [], practice: [], profile: "mine", experiment: null }, backup);
  assert.equal(mine.profile, "mine");
  assert.throws(() => planRestore({}, { app: "something-else" }), /isn't a Pour-Over Coach backup/);
});

test("backup nudge every 10 brews", () => {
  const h = Array.from({ length: 12 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}T08:00:00Z` }));
  assert.deepEqual(backupDue(h, null), { since: 12, nudge: true });
  assert.deepEqual(backupDue(h, "2026-12-05T00:00:00Z"), { since: 8, nudge: false });
});
