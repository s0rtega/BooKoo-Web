// Pour steps from a plan, scaling a recipe to another dose, and weighing the dose on the scale.
// Pure functions and data, no browser APIs.
import { parsePlan, parseTime, fmtTime } from "./protocol.js";

/**
 * The plan as pour steps. A plan point "1:15=120" means: be at 120 g by 1:15. A pour starts when the
 * previous point's time is reached (0:00 for the first), so a flat stretch (same grams) is a wait.
 *   [{ i, from, to, startAt, endBy }]   grams from → to, seconds startAt → endBy
 */
export function pourSteps(plan) {
  const pts = Array.isArray(plan) ? plan : parsePlan(plan);
  const steps = [];
  let prev = { t: 0, g: 0 };
  for (const p of pts) {
    if (p.g > prev.g + 0.5) steps.push({ i: steps.length, from: prev.g, to: p.g, startAt: prev.t, endBy: p.t });
    prev = p;
  }
  return steps;
}

const mmss = (s) => fmtTime(s).slice(0, -2);

/**
 * A plan from pour windows ({start, end, toG}): flat while you wait, then a ramp across each window.
 *   [{start:"0:45", end:"1:00", toG:120}, …] → "…,0:45=45,1:00=120,…"
 */
export function planFromSteps(steps) {
  const out = [];
  let prev = { t: 0, g: 0 };
  for (const s of steps || []) {
    const a = parseTime(s.start), b = parseTime(s.end);
    if (!(b > a) || !(s.toG > prev.g)) continue;
    if (a > prev.t + 0.5) out.push({ t: a, g: prev.g });
    out.push({ t: b, g: s.toG });
    prev = { t: b, g: s.toG };
  }
  return out.map((p) => `${mmss(p.t)}=${p.g}`).join(",");
}

const POUR_CUE = /pour|water|bloom|\bto\b|spiral|circle|centre|center|middle|finish by/i;
/**
 * A plan point says when a pour should be finished ("0:55=120"), not when it starts, so a recipe like the 4:6
 * (pours start at 0:45, finish by 0:55) reads as one slow ramp from the bloom. When a spoken cue about pouring
 * falls inside a stretch, that's when the pour starts: add a hold (same grams as before) at that time.
 * Returns the plan text, unchanged when no cue applies.
 */
export function withHolds(plan, cues = []) {
  const pts = Array.isArray(plan) ? plan : parsePlan(plan);
  const starts = (cues || []).filter((c) => POUR_CUE.test(c?.say || "")).map((c) => parseTime(c.at)).filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  let prev = { t: 0, g: 0 };
  for (const p of pts) {
    const c = starts.find((x) => x > prev.t + 0.5 && x < p.t - 1);
    if (c != null && p.g > prev.g + 0.5 && out.length < 29) out.push({ t: c, g: prev.g });
    out.push(p);
    prev = p;
  }
  return out.map((p) => `${mmss(p.t)}=${p.g}`).join(",");
}
/** Spoken cues that follow the plan: "Pour to 120" at the start of each pour. */
export function cuesFromPlan(plan) {
  return pourSteps(plan).map((s) => ({ at: mmss(s.startAt), say: s.i === 0 ? `Bloom, pour to ${Math.round(s.to)}` : `Pour to ${Math.round(s.to)}` }));
}

const round5 = (g) => Math.round(g / 5) * 5;

/**
 * A recipe adapted to another dose: plan grams scaled (rounded to 5 g), times kept, cues regenerated.
 * Returns { recipe, warnings }. The original isn't touched.
 */
export function scaleRecipe(r, dose) {
  const from = Number(r.doseG), to = Math.round(Number(dose) * 10) / 10;
  if (!(from > 0)) throw new Error("This recipe has no dose to scale from.");
  if (!(to >= 5 && to <= 60)) throw new Error("Pick a dose between 5 and 60 g.");
  const k = to / from;
  // keep the recipe's waits: from its pour windows, or else its cues (the cues are regenerated below)
  const pts = parsePlan(r.steps?.length ? planFromSteps(r.steps) : withHolds(r.plan, r.cues));
  const total = pts.at(-1)?.g || 0;
  const plan = pts.map((p) => `${mmss(p.t)}=${p.g === total ? Math.round(total * k) : round5(p.g * k)}`).join(",");
  const warnings = [];
  const steps = pourSteps(plan);
  const fastest = Math.max(0, ...steps.map((s) => (s.to - s.from) / Math.max(1, s.endBy - s.startAt)));
  const rate = r.pourRateGs ? Math.round(r.pourRateGs * k * 2) / 2 : null;
  if (Math.max(fastest, rate || 0) > 8) warnings.push(`It now needs about ${Math.max(fastest, rate || 0).toFixed(1)} g/s in places: too fast for a gentle gooseneck pour. Stretch the pour times a little.`);
  if (["v60", "origami", "kalita", "april", "orea"].includes(r.dripper) && (to < 12 || to > 25)) warnings.push(`${to} g is outside what this dripper usually handles well (about 12–25 g).`);
  const bed = k > 1.05 ? `Deeper coffee bed than the original: start 2–4 K-Ultra clicks coarser and expect 15–30 s longer.`
    : k < 0.95 ? `Shallower coffee bed than the original: start 2–3 K-Ultra clicks finer and expect it to finish sooner.` : "";
  return {
    warnings,
    recipe: {
      ...r, id: null, createdAt: null,
      name: `${r.name.replace(/ · \d+(\.\d)? g \(adapted\)$/, "")} · ${to} g (adapted)`.slice(0, 80),
      doseG: to, plan, pourRateGs: rate,
      // deeper bed → a little coarser; the grinder setting shown for the recipe includes this
      grindAdjust: Math.round(((Number(r.grindAdjust) || 0) + (k > 1.05 ? 0.3 : k < 0.95 ? -0.2 : 0)) * 10) / 10,
      cues: cuesFromPlan(plan),
      ...(r.steps?.length ? { steps: r.steps.map((s) => ({ ...s, toG: s.toG === total ? Math.round(total * k) : round5(s.toG * k),
        ...(s.rateGs ? { rateGs: Math.round(s.rateGs * k * 2) / 2 } : {}) })) } : {}),
      notes: [`Adapted from ${from} g to ${to} g (×${k.toFixed(2)}). ${bed}`.trim(), r.notes || ""].filter(Boolean).join("\n").slice(0, 1000),
      source: (r.source ? `Adapted: ${r.source}` : "Adapted recipe").slice(0, 60),
    },
  };
}

/** Weighing the beans: is the reading steady? samples [{at (ms), g}], newest last. Returns the steady weight or null. */
export function steadyWeight(samples, { windowMs = 1500, tol = 0.1, min = 1 } = {}) {
  if (!samples.length) return null;
  const now = samples.at(-1).at;
  const win = samples.filter((s) => s.at >= now - windowMs);
  if (win.length < 5 || now - samples[0].at < windowMs) return null;
  const gs = win.map((s) => s.g);
  if (Math.max(...gs) - Math.min(...gs) > tol) return null;
  const mean = gs.reduce((a, b) => a + b, 0) / gs.length;
  return mean >= min ? Math.round(mean * 10) / 10 : null;
}

/** What to do with the dose in the cup: target 20.0, measured 20.3 → "take out about 2 beans". One light-roast bean ≈ 0.15 g. */
export function doseAdvice(measured, target, beanG = 0.15) {
  if (!(measured > 0)) return { ok: false, text: "Add the beans." };
  if (!(target > 0)) return { ok: true, text: `${measured.toFixed(1)} g.` };
  const d = Math.round((measured - target) * 10) / 10;
  if (Math.abs(d) <= 0.1) return { ok: true, text: `On target (${d >= 0 ? "+" : ""}${d.toFixed(1)} g).` };
  const beans = Math.max(1, Math.round(Math.abs(d) / beanG));
  return { ok: false, text: d > 0 ? `${d.toFixed(1)} g over: take out about ${beans} bean${beans > 1 ? "s" : ""}.` : `${(-d).toFixed(1)} g under: add about ${beans} bean${beans > 1 ? "s" : ""}.` };
}

/**
 * Guided pouring: which step you're on, how much is left, when the next pour starts, and when to sound
 * a tone. Steps advance on weight (held for holdS, so a swirl or a bump doesn't count), not on time.
 *   update(t, g) → { phase: "pour"|"wait"|"done", step, toGo, nextIn, events: ["tick"|"go"|"stop"] }
 */
export class PourGuide {
  constructor(plan, { lead = 6, holdS = 0.5, tol = 1.5 } = {}) {
    this.steps = pourSteps(plan); this.lead = lead; this.holdS = holdS; this.tol = tol;
    this.i = 0; this.heldSince = null; this.fired = new Set();
    this.peak = 0; this.lastRiseT = 0; this.restG = null; // where the weight settled after the last pour
  }
  once(key, events, name) { if (!this.fired.has(key)) { this.fired.add(key); events.push(name); } }
  update(t, g) {
    const events = [];
    let step = this.steps[this.i];
    if (g > this.peak + 0.3) { this.peak = g; this.lastRiseT = t; }
    // done with this step once the weight has held at the target
    if (step && g >= step.to - this.tol) {
      this.heldSince ??= t;
      if (t - this.heldSince >= this.holdS) { this.i++; this.heldSince = null; this.restG = null; step = this.steps[this.i]; }
    } else this.heldSince = null;
    if (!step) return { phase: "done", step: null, toGo: 0, nextIn: null, events };
    // the pour has stopped once the weight hasn't risen for a second: an overshoot past the last target is still that pour
    if (this.restG == null && t - this.lastRiseT >= 1) this.restG = Math.max(step.from, this.peak);
    // already pouring the next step: rising again after the weight settled, or far past the last target
    const early = (this.restG != null && g > this.restG + 3) || g > step.from + Math.max(15, (step.to - step.from) / 4);
    if (t < step.startAt - 0.2 && !early) {
      const nextIn = step.startAt - t;
      if (step.i > 0) for (const n of [3, 2, 1]) if (nextIn <= n && nextIn > n - 1) this.once(`${step.i}:${n}`, events, "tick");
      return { phase: "wait", step, toGo: step.to - g, nextIn, events };
    }
    if (step.i > 0) this.once(`${step.i}:go`, events, "go");
    // a double beep a few grams before the target, or at the finish-by time if you're behind
    if (g >= step.to - this.lead || (step.endBy > step.startAt && t >= step.endBy)) this.once(`${step.i}:stop`, events, "stop");
    return { phase: "pour", step, toGo: Math.max(0, step.to - g), nextIn: null, events };
  }
}

/**
 * A pace tone when the pour has been outside the target band for a while: "slow" (pour faster) or "fast"
 * (pour slower). Silence means good. mem keeps the timing between calls.
 */
export function paceTone(t, flow, target, mem, { band = 0.2, pouring = 0.8, afterS = 2, everyS = 4.5 } = {}) {
  if (!target || !(flow > pouring)) { mem.outSince = null; return null; }
  const dir = flow > target * (1 + band) ? "fast" : flow < target * (1 - band) ? "slow" : null;
  if (!dir || dir !== mem.dir) { mem.dir = dir; mem.outSince = dir ? t : null; return null; }
  if (t - mem.outSince < afterS || t - (mem.lastAt ?? -1e9) < everyS) return null;
  mem.lastAt = t;
  return dir;
}
