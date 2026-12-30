import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SteadyWeight, calmMovement } from "../steady.js";
import { timelineOf, StepGuide } from "../steps.js";
import { analyseBrew } from "../analysis.js";

const fixture = (n) => JSON.parse(readFileSync(new URL(`./fixtures/brew-2026-12-05-${n}.json`, import.meta.url))).points.map((p) => ({ t: p.time ?? p.t, g: p.weight ?? p.g }));
/** Feed a made-up weight every 0.1 s and collect what the filter says. */
const feed = (f, to, strict) => { const s = new SteadyWeight(), out = []; for (let i = 0; i <= to * 10; i++) { const t = i / 10; s.update(t, f(t), strict?.(t)); out.push({ t, g: s.g, moving: s.moving }); } return out; };

test("a pour is followed reading by reading", () => {
  for (const rate of [2, 5, 12]) for (const p of feed((t) => Math.min(t, 10) * rate, 14)) { assert.equal(p.moving, false); assert.ok(Math.abs(p.g - Math.min(p.t, 10) * rate) < 0.01); }
});

test("a push on the lever, a stir and a lift to swirl never count as water", () => {
  const moves = { push: (u) => (u < 1.5 ? 250 : 0), stir: (u) => (u < 6 ? 30 * Math.abs(Math.sin(u * 7)) + 8 * Math.sin(u * 17) : 0), lift: (u) => (u < 3 ? -400 : 0) };
  for (const [name, m] of Object.entries(moves)) {
    const out = feed((t) => 100 + (t >= 5 ? m(t - 5) : 0), 16);
    assert.ok(out.every((p) => p.g < 104 && p.g > 96), name); assert.ok(out.some((p) => p.moving), name); assert.equal(out.at(-1).moving, false, name);
  }
});

test("water poured during the movement is counted once it calms, with the time it may have started", () => {
  const s = new SteadyWeight(); let from = null;
  for (let i = 0; i <= 160; i++) { const t = i / 10; s.update(t, 100 + Math.min(Math.max(t - 5, 0), 5) * 6 + (t >= 5 && t < 9 ? 60 * Math.sin(t * 8) : 0)); from ??= s.calmedFrom; }
  assert.ok(Math.abs(s.g - 130) < 0.1); assert.ok(from >= 5 && from < 5.3);
});

test("something put on the scale and left there is accepted, and so is taking it off again", () => {
  const out = feed((t) => 100 + (t >= 5 && t < 20 ? 80 : 0), 25);
  assert.equal(out.find((p) => p.t === 8).g, 100); assert.equal(out.find((p) => p.t === 15).g, 180); assert.equal(out.at(-1).g, 100);
});

test("real brews: no pour is mistaken for movement", () => {
  // brew 1: only the bump at 3 s and the lift at the end
  const s = new SteadyWeight(), starts = [];
  for (const p of fixture("01")) { const was = s.moving; s.update(p.t, p.g); if (!was && s.moving) starts.push(Math.round(p.t)); }
  assert.deepEqual(starts, [3, 173]);
});

test("Switch: a push on the lever doesn't skip the next pour", () => {
  const tl = timelineOf({ dripper: "switch", cues: [{ at: "0:38", say: "Open the valve" }], steps: [{ start: "0:00", end: "0:10", toG: 40 }, { start: "0:40", end: "0:56", toG: 120 }, { start: "1:30", end: "1:46", toG: 200 }], plan: "0:10=40,0:56=120,1:46=200" });
  const g = new StepGuide(tl), s = new SteadyWeight(), poured = new Set(); let o;
  const water = (t) => { let w = 0; for (const p of [[0, 10, 0, 40], [40, 56, 40, 120], [90, 106, 120, 200]]) if (t >= p[0]) w = Math.min(p[3], p[2] + (p[3] - p[2]) * (t - p[0]) / (p[1] - p[0])); return w; };
  for (let i = 0; i < 1200; i++) {
    const t = i / 10; s.update(t, water(t) + (t >= 38 && t < 38.6 ? 250 : 0), o?.phase === "action");
    o = g.update(t, s.g, 0, true, s.calmedFrom); if (o.phase === "pour") poured.add(o.item.to); assert.equal(o.over || 0, 0);
  }
  assert.deepEqual([...poured], [40, 120, 200]); assert.equal(o.phase, "drain"); assert.ok(g.delay < 1);
});

test("a finished recording: movement is bridged, pours and the final lift stay", () => {
  const water = (t) => (t < 10 ? t * 5 : t < 40 ? 50 : Math.min(150, 50 + (t - 40) * 5)), pts = [];
  for (let i = 0; i <= 900; i++) { const t = i / 10; pts.push({ t, g: t >= 85 ? -200 : water(t) + (t >= 15 && t < 22 ? 40 + 35 * Math.sin(t * 5) : 0) }); }
  const a = analyseBrew(pts, { dose: 10 });
  assert.equal(a.pours.length, 2); assert.ok(Math.abs(a.finalG ?? a.pours.at(-1).endG) - 150 < 1); assert.equal(a.quality.movement.length, 1);
  assert.ok(Math.abs(a.quality.liftAt - 85) < 0.5);
  assert.deepEqual(calmMovement(pts.filter((p) => p.t > 40 && p.t < 80).map((p) => ({ ...p }))), []);
});
