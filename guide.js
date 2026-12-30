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

const UNITS = "one two three four five six seven eight nine".split(" ");
const TEENS = "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** A spoken number: "one twenty" → 120, "two hundred ten" → 210, "forty five" → 45, "120" → 120. */
export function spokenNumber(text) {
  const w = String(text).toLowerCase().trim().split(/[\s-]+/);
  if (w.length === 1 && /^\d+$/.test(w[0])) return Number(w[0]);
  const under100 = (a) => {
    if (!a.length) return 0;
    if (a.length === 1 && UNITS.includes(a[0])) return UNITS.indexOf(a[0]) + 1;
    if (a.length === 1 && TEENS.includes(a[0])) return TEENS.indexOf(a[0]) + 10;
    if (TENS.includes(a[0]) && a.length <= 2 && (a.length === 1 || UNITS.includes(a[1]))) return (TENS.indexOf(a[0]) + 2) * 10 + (a[1] ? UNITS.indexOf(a[1]) + 1 : 0);
    return NaN;
  };
  const n = under100(w);
  if (Number.isFinite(n)) return n;
  if (!UNITS.includes(w[0])) return NaN;
  return (UNITS.indexOf(w[0]) + 1) * 100 + under100(w.slice(w[1] === "hundred" ? 2 : 1).filter((x) => x !== "and"));
}
const WORD = `(?:${[...UNITS, ...TEENS, ...TENS, "hundred"].join("|")})`;
const SPOKEN = new RegExp(`(\\b(?!${WORD}\\b)[a-z]+\\s+)?\\b(\\d{1,4}|${WORD}(?:[\\s-]+(?:and\\s+)?${WORD})*)\\b(\\s*(?:g\\b|grams?\\b|°|degrees?\\b|c\\b|seconds?\\b|minutes?\\b))?(?!:\\d)`, "gi");

/**
 * The recipe's own cues with new weights: "Valve closed, bloom to fifty" → "Valve closed, bloom to 60". Valve, swirl
 * and kettle instructions stay word for word. Only numbers that are one of the old plan's weights change (map: old → new
 * grams), or an amount to add ("add one hundred grams", × k). Times ("by one fifty five") and temperatures don't.
 */
export function rescaleCues(cues, map, k = 1) {
  return (cues || []).map((c) => {
    const say = String(c.say).split(/([,.;]\s*|\s+then\s+)/).map((part) => (/kettle\s+to\b/i.test(part) ? part
      : part.replace(SPOKEN, (all, before = "", num, unit = "") => {
        if (/^(by|at|for|after|kettle|pour)\s+$/i.test(before) && !/^pour\s/i.test(before)) return all;
        if (/°|degree|^\s*c$|second|minute/i.test(unit)) return all;
        const n = spokenNumber(num);
        if (/^add\s+$/i.test(before) && /g/i.test(unit)) return `${before}${Math.round(n * k)}${unit}`;
        return map.has(n) && map.get(n) !== n ? `${before}${map.get(n)}${unit}` : all;
      }))).join("");
    return { ...c, say };
  });
}

/** Each pour that has no cue of its own (from 5 s before it starts until it ends) gets a plain "Pour to 180". */
function fillCues(cues, plan) {
  const at = (c) => parseTime(c.at);
  const extra = pourSteps(plan).filter((s) => !cues.some((c) => at(c) >= s.startAt - 5 && at(c) <= s.endBy))
    .map((s) => ({ at: mmss(s.startAt), say: s.i === 0 ? `Bloom, pour to ${Math.round(s.to)}` : `Pour to ${Math.round(s.to)}` }));
  return [...cues, ...extra].sort((a, b) => at(a) - at(b)).slice(0, 20);
}

/**
 * A recipe whose plan text was edited: its pour windows and cues have to follow, because the guide uses those.
 * Same number of pours: each window keeps its start and takes the new finish time and weight. Otherwise the windows
 * go (the plan alone guides). Unchanged plan: the recipe comes back as it is.
 */
export function withEditedPlan(r, plan) {
  const norm = (p) => parsePlan(p).map((x) => `${x.t}=${x.g}`).join();
  if (norm(r.plan) === norm(plan)) return { ...r, plan };
  const pts = pourSteps(plan), old = pourSteps(r.plan);
  let steps = null;
  if (r.steps?.length && r.steps.length === pts.length) {
    let prevEnd = 0;
    steps = r.steps.map((s, i) => {
      const from = parseTime(s.start), end = pts[i].endBy, start = from >= prevEnd && from < end ? from : prevEnd;
      prevEnd = end;
      return { ...s, start: mmss(start), end: mmss(end), toG: pts[i].to };
    });
  }
  const { steps: _, ...rest } = r;
  const map = old.length === pts.length ? new Map(old.map((s, i) => [s.to, pts[i].to])) : new Map();
  // a different number of pours: old "pour to X" cues would be wrong, the valve, swirl and kettle ones still matter
  const cues = old.length === pts.length ? rescaleCues(r.cues, map) : (r.cues || []).filter((c) => ACTION_CUE.test(c.say) && !/\bto\b/i.test(c.say));
  return { ...rest, plan, ...(steps ? { steps } : {}), ...(r.cues?.length ? { cues } : {}) };
}
const ACTION_CUE = /valve|switch|swirl|stir|spin|kettle|cool|drain|server/i;
/** When the last valve move, swirl or stir is due (seconds), or null: until then, lifting the dripper isn't the end. */
export function lastActionAt(cues) {
  const ts = (cues || []).filter((c) => /valve|swirl|stir|spin/i.test(c?.say || "") && !/finish|drained/i.test(c.say)).map((c) => parseTime(c.at)).filter(Number.isFinite);
  return ts.length ? Math.max(...ts) : null;
}

/**
 * Taring in the middle of a brew: the scale goes back to 0, but the water already poured is still there.
 * Tell it about the tap, feed it every reading, and add its offset to the reading.
 */
export class TareKeeper {
  constructor() { this.offset = 0; this.pending = null; }
  tapped(now, g) { this.pending = { until: now + 3000, peak: g }; }
  reading(now, g) {
    const p = this.pending;
    if (p) {
      if (Math.abs(g) < 2 && p.peak - g > 1) { this.offset += p.peak; this.pending = null; }
      else if (now > p.until) this.pending = null;
      else p.peak = Math.max(p.peak, g);
    }
    return g + this.offset;
  }
}

/**
 * A recipe adapted to another dose: plan grams scaled (rounded to 5 g), times kept, cues kept with the new weights.
 * Returns { recipe, warnings }. The original isn't touched.
 */
export function scaleRecipe(r, dose) {
  const from = Number(r.doseG), to = Math.round(Number(dose) * 10) / 10;
  if (!(from > 0)) throw new Error("This recipe has no dose to scale from.");
  if (!(to >= 5 && to <= 60)) throw new Error("Pick a dose between 5 and 60 g.");
  const k = to / from;
  // keep the recipe's waits: from its pour windows, or else its cues
  const pts = parsePlan(r.steps?.length ? planFromSteps(r.steps) : withHolds(r.plan, r.cues));
  const total = pts.at(-1)?.g || 0;
  const plan = pts.map((p) => `${mmss(p.t)}=${p.g === total ? Math.round(total * k) : round5(p.g * k)}`).join(",");
  const warnings = [];
  const steps = pourSteps(plan);
  const fastest = Math.max(0, ...steps.map((s) => (s.to - s.from) / Math.max(1, s.endBy - s.startAt)));
  const rate = r.pourRateGs ? Math.round(r.pourRateGs * k * 2) / 2 : null;
  if (Math.max(fastest, rate || 0) > 8) warnings.push(`It now needs about ${Math.max(fastest, rate || 0).toFixed(1)} g/s in places: too fast for a gentle gooseneck pour. Stretch the pour times a little.`);
  if (["v60", "origami", "kalita", "april", "orea"].includes(r.dripper) && (to < 12 || to > 25)) warnings.push(`${to} g is outside what this dripper usually handles well (about 12–25 g).`);
  if (r.dripper === "alpha" && (to < 10 || to > 18)) warnings.push(`${to} g is outside what a size 01 dripper usually handles well (about 10–18 g).`);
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
      cues: fillCues(rescaleCues(r.cues, new Map(pts.map((p) => [p.g, p.g === total ? Math.round(total * k) : round5(p.g * k)])), k), plan),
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
 *   update(t, g) → { phase: "pour"|"wait"|"done", step, toGo, nextIn, over, flowing, events: ["tick"|"go"|"stop"] }
 * over: grams past the last target. flowing: still pouring past it, so the brewer should stop.
 */
export class PourGuide {
  constructor(plan, { lead = 6, holdS = 0.5, tol = 1.5 } = {}) {
    this.steps = pourSteps(plan); this.lead = lead; this.holdS = holdS; this.tol = tol;
    this.i = 0; this.heldSince = null; this.fired = new Set();
    this.peak = 0; this.lastRiseT = 0; this.restG = null; // where the weight settled after the last pour
    this.stillG = 0; this.stillT = 0; // since when the weight has been still
  }
  once(key, events, name) { if (!this.fired.has(key)) { this.fired.add(key); events.push(name); } }
  /** Leave the current pour where it is. */
  skip() { this.i = Math.min(this.i + 1, this.steps.length); this.heldSince = null; this.restG = null; }
  update(t, g) {
    const events = [];
    let step = this.steps[this.i];
    if (g > this.peak + 0.3) { this.peak = g; this.lastRiseT = t; }
    else if (g < this.peak - 3) { this.peak = g; if (this.restG != null) this.restG = Math.min(this.restG, Math.max(this.steps[this.i]?.from ?? 0, g)); } // that peak was a hand, not water
    if (Math.abs(g - this.stillG) > 0.5) { this.stillG = g; this.stillT = t; }
    // done with this step once the weight has held at the target
    if (step && g >= step.to - this.tol) {
      this.heldSince ??= t;
      if (t - this.heldSince >= this.holdS) { this.i++; this.heldSince = null; this.restG = null; step = this.steps[this.i]; }
    } else this.heldSince = null;
    // stopped a little short and stayed there: that pour is over. So is a half-done one once the next pour is due.
    if (step && this.heldSince == null && t - this.stillT >= 3) {
      const size = step.to - step.from, short = step.to - g, next = this.steps[this.i + 1];
      if (short <= Math.max(5, size * 0.1) && short < size / 2 || next && t >= next.startAt && short <= size / 2) {
        this.i++; this.restG = null; step = this.steps[this.i];
      }
    }
    if (!step) return { phase: "done", step: null, toGo: 0, nextIn: null, events };
    // the pour has stopped once the weight hasn't risen for a second: an overshoot past the last target is still that pour
    if (this.restG == null && t - this.lastRiseT >= 1) this.restG = Math.max(step.from, this.peak);
    // already pouring the next step: rising again after the weight settled. Without a pause it's still the last pour, going over
    const early = this.restG != null && g > this.restG + 3;
    if (t < step.startAt - 0.2 && !early) {
      const nextIn = step.startAt - t;
      if (step.i > 0) for (const n of [3, 2, 1]) if (nextIn <= n && nextIn > n - 1) this.once(`${step.i}:${n}`, events, "tick");
      const over = step.i > 0 ? Math.max(0, g - step.from) : 0, flowing = this.restG == null && over >= 5;
      if (flowing && over >= 8) this.once(`${step.i}:over`, events, "stop");
      return { phase: "wait", step, toGo: step.to - g, nextIn, over, flowing, events };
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
