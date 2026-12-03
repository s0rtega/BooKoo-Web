// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseBrew, brewSummary } from "../analysis.js";
import { COACH_SCHEMA, buildCoachMessage, historyEntry, explainError, MODEL } from "../coach.js";

const PLAN = "0:45=45,1:15=120,1:45=180,2:15=230,3:30=300";
// [start s, end s, cumulative g]: the default V60 recipe, sampled at 5 Hz, starting 3 s after the timer
function brew(pours = [[0, 10, 45], [45, 60, 120], [75, 90, 180], [105, 118, 230], [135, 190, 300]], offset = 3) {
  const pts = [];
  for (let i = 0; i <= 220 * 5; i++) {
    const t = i / 5; let g = 0, last = 0;
    for (const [a, b, e] of pours) { if (t >= b) { g = e; last = e; } else if (t >= a) { g = last + (e - last) * (t - a) / (b - a); break; } else break; }
    pts.push({ t: t + offset, g, flow: 0 });
  }
  return pts;
}

test("analysis finds the five pours, the bloom and the final weight", () => {
  const a = analyseBrew(brew(), { dose: 20, planText: PLAN });
  assert.equal(a.pours.length, 5);
  assert.ok(Math.abs(a.clockOffset - 3) < 0.3, "clock starts when water lands");
  assert.ok(Math.abs(a.final - 300) < 0.5);
  assert.ok(Math.abs(a.bloom.grams - 45) < 1);
  assert.ok(Math.abs(a.bloom.rest - 45) < 0.5);
  assert.ok(Math.abs(a.lastPourEnd - 190) < 0.6);
  for (const c of a.checkpoints) assert.ok(Math.abs(c.actual - c.g) < 1.5, `checkpoint ${c.t}`);
});

test("late pours show as negative margin against the plan", () => {
  const late = [[0, 10, 45], [65, 80, 120], [95, 110, 180], [125, 138, 230], [155, 210, 300]];
  const s = brewSummary(analyseBrew(brew(late), { dose: 20, planText: PLAN }));
  const cp = s.checkpoints[1];
  assert.equal(cp.time, "1:15");
  assert.ok(Math.abs(cp.actualG - 95) < 1);
  assert.ok(Math.abs(cp.marginS + 5) < 0.6);
  assert.equal(s.ratio, "1:15.0");
});

test("too few points gives no analysis", () => {
  assert.equal(analyseBrew([{ t: 0, g: 0 }, { t: 1, g: 2 }]), null);
});

test("structured output schema requires every property it declares", () => {
  const check = (node) => {
    if (node.type === "object") {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort());
      Object.values(node.properties).forEach(check);
    }
    if (node.type === "array") check(node.items);
  };
  check(COACH_SCHEMA);
  assert.equal(MODEL, "claude-opus-5-5");
});

test("coach message carries profile, history and this brew", () => {
  const stored = { date: "2026-12-01T08:00:00Z", name: "Kenya", dose: 20, plan: PLAN,
    taste: { rating: 7, notes: "a bit sour", grind: "7.3", waterC: 93 },
    summary: { finalWeightG: 300, bloom: { grams: 45 }, lastPourEnd: "3:10" },
    coaching: { oneChange: { change: "Grind 3 clicks finer" } } };
  const h = historyEntry(stored);
  assert.equal(h.date, "2026-12-01");
  assert.equal(h.coachChange, "Grind 3 clicks finer");
  const msg = buildCoachMessage({ profile: "V60, K-Ultra", history: [h], brew: { rating: 8 } });
  assert.match(msg, /V60, K-Ultra/);
  assert.match(msg, /Grind 3 clicks finer/);
  assert.match(msg, /"rating":8/);
  assert.match(buildCoachMessage({ profile: "", history: [], brew: {} }), /first coached brew/);
});

test("errors without the SDK fall back to the message", () => {
  assert.equal(explainError(null, new Error("boom")), "boom");
});

test("steady pours show low wobble and full time on target; surging pours don't", () => {
  // steady: 5 g/s throughout the second pour
  const steady = analyseBrew(brew(), { dose: 20, planText: PLAN, targetRate: 5 });
  const p2 = steady.pours[1];
  assert.ok(p2.sd < 0.6, `steady wobble ${p2.sd}`);
  assert.ok(p2.inBand > 0.8, `steady on target ${p2.inBand}`);
  // surging: the same 75 g poured as 10 g/s bursts with pauses
  const pts = [];
  for (let i = 0; i <= 120 * 5; i++) {
    const t = i / 5;
    let g = t < 10 ? t * 4.5 : 45;
    if (t >= 45) { const k = Math.min(t - 45, 15); g = 45 + Math.min(75, 10 * (Math.floor(k / 3) * 1.5 + Math.min(k % 3, 1.5))); }
    pts.push({ t, g });
  }
  const surge = analyseBrew(pts, { targetRate: 5 }).pours[1];
  assert.ok(surge.sd > 2, `surging wobble ${surge.sd}`);
  assert.ok(surge.inBand < 0.5, `surging on target ${surge.inBand}`);
  const s = brewSummary(steady);
  assert.equal(s.targetRateGs, 5);
  assert.ok("rateWobbleGs" in s.pours[0] && "onTargetPct" in s.pours[0]);
});

test("the coach calls the Messages API directly, with the browser header and no third-party library", async () => {
  const { claudeRequest, API_VERSION } = await import("../coach.js");
  const r = claudeRequest({ apiKey: "sk-test", system: "s", content: [{ type: "text", text: "hi" }], schema: { type: "object" }, effort: "low", maxTokens: 10 });
  assert.equal(r.headers["x-api-key"], "sk-test");
  assert.equal(r.headers["anthropic-version"], API_VERSION);
  assert.equal(r.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(r.headers["anthropic-beta"], "server-side-fallback-2026-07-01");
  const body = JSON.parse(r.body);
  assert.equal(body.model, MODEL); assert.equal(body.fallbacks, "default");
  assert.deepEqual(body.output_config, { effort: "low", format: { type: "json_schema", schema: { type: "object" } } });
  assert.equal(explainError(401), "Your API key was rejected. Check it in Coach settings.");
  assert.match(explainError(400, null, "bad schema"), /bad schema/);
  assert.match(explainError(null, new TypeError("Failed to fetch")), /Couldn't reach Claude/);
});
