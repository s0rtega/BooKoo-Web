// Pour steps from a plan, scaling a recipe to another dose, and weighing the dose on the scale.
// Pure functions and data, no browser APIs.
import { parsePlan, fmtTime } from "./protocol.js";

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
  const pts = parsePlan(r.plan);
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
