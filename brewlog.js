// Tasting form, "what changed since the last brew", and dial-in experiments.
// Pure functions and data, no browser APIs, so they can be tested in Node.
import { analyseBrew, brewSummary } from "./analysis.js";

/** The structured tasting form. Bipolar scales run -2..2 with 0 = just right. */
export const SENSORY = [
  { key: "strength", label: "Strength", values: [-2, -1, 0, 1, 2], words: ["very weak", "weak", "just right", "strong", "very strong"] },
  { key: "balance", label: "Sour ↔ bitter", values: [-2, -1, 0, 1, 2], words: ["very sour", "sour", "balanced", "bitter", "very bitter"] },
  { key: "sweetness", label: "Sweetness", values: [1, 2, 3, 4, 5], words: ["none", "low", "some", "sweet", "very sweet"] },
  { key: "body", label: "Body", values: [1, 2, 3, 4, 5], words: ["thin", "light", "medium", "full", "heavy"] },
  { key: "dryness", label: "Dry / astringent finish", values: [1, 2, 3, 4, 5], words: ["none", "slight", "some", "dry", "very dry"] },
  { key: "clarity", label: "Clarity", values: [1, 2, 3, 4, 5], words: ["muddy", "a bit muddy", "ok", "clear", "very clear"] },
  { key: "finish", label: "Aftertaste", values: [1, 2, 3, 4, 5], words: ["none", "short", "medium", "long", "very long"] },
  { key: "cooled", label: "As it cooled", values: [-1, 0, 1], words: ["got worse", "same", "got better"] },
];

export const FLAVOUR_TAGS = ["floral", "citrus", "berry", "stone fruit", "tropical", "apple / pear", "grape / wine", "tea-like",
  "caramel", "honey", "chocolate", "nutty", "spice", "fermented", "papery", "roasty", "earthy"];

/** {strength: -1, sweetness: 4} → {strength: "weak", sweetness: "sweet"}: words read better for the coach and for people. */
export function sensoryWords(sensory = {}) {
  const out = {};
  for (const s of SENSORY) {
    const i = s.values.indexOf(sensory[s.key]);
    if (i >= 0) out[s.key] = s.words[i];
  }
  return out;
}

/** Experiments: one variable, a few values, everything else held still. */
export const VARIABLES = {
  grind: { label: "Grind", unit: "", example: "7.0, 7.3, 7.6" },
  waterC: { label: "Water temperature", unit: "°C", example: "92, 94, 96" },
  dose: { label: "Dose", unit: "g", example: "19, 20, 21" },
  pourRate: { label: "Pour rate", unit: "g/s", example: "4, 5, 6" },
  bloom: { label: "Bloom water", unit: "g", example: "40, 50, 60" },
  other: { label: "Something else", unit: "", example: "no swirl, swirl" },
};

export function parseValues(text) {
  return String(text || "").split(/[,;]/).map((v) => v.trim()).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
}

/** The fields compared between brews, with how to read each from a stored brew. */
const FIELDS = [
  ["coffee", "coffee", (b) => b.taste?.coffee || b.name || ""],
  ["grind", "grind", (b) => b.taste?.grind || ""],
  ["waterC", "water °C", (b) => b.taste?.waterC ?? null],
  ["dose", "dose g", (b) => b.dose ?? null],
  ["pourRate", "target pour rate", (b) => b.targetRate ?? null],
  ["plan", "plan", (b) => b.plan || ""],
];

/**
 * What changed from `prev` to `cur` (both stored brews, or {taste, dose, targetRate, plan} shapes).
 * Returns [{key, label, from, to}]. Blank values on either side don't count as a change.
 */
export function diffBrews(prev, cur) {
  if (!prev || !cur) return [];
  const out = [];
  for (const [key, label, get] of FIELDS) {
    const a = get(prev), b = get(cur);
    if (a === "" || a == null || b === "" || b == null) continue;
    const same = typeof a === "number" || typeof b === "number" ? Math.abs(Number(a) - Number(b)) < 1e-9 : String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    if (!same) out.push({ key, label, from: a, to: b });
  }
  return out;
}

export const describeChanges = (changes) => changes.map((c) => `${c.label} ${c.from} → ${c.to}`).join(", ");

/**
 * Warnings for a brew inside an experiment: anything other than the experiment's variable that changed
 * since the experiment's previous brew. `bloom` and `other` are free choices, so the plan may change for bloom.
 */
export function experimentWarnings(exp, prev, cur) {
  if (!exp || !prev) return [];
  const allowed = new Set([exp.variable === "bloom" ? "plan" : exp.variable, "coffee"]);
  return diffBrews(prev, cur).filter((c) => !allowed.has(c.key));
}

/** A brew that tests the value fairly: finished, on the brewer's own gear, and nothing else changed. */
const counts = (b) => !b.guest && !b.creative && b.early == null && !b.experiment.off;
/** The next value to brew: the first one with no brew yet (or the one with fewest brews). */
export function nextValue(exp, history) {
  if (!exp?.values?.length) return null;
  const n = (v) => history.filter((b) => b.experiment?.id === exp.id && b.experiment.value === v && counts(b)).length;
  return [...exp.values].sort((a, b) => n(a) - n(b) || exp.values.indexOf(a) - exp.values.indexOf(b))[0];
}

/**
 * One row per value: how many brews, and the averages of what mattered.
 * history: stored brews (newest first), each with experiment {id, value}, taste {rating, sensory} and summary.
 */
export function experimentRows(exp, history) {
  const avg = (xs) => { const v = xs.filter((x) => Number.isFinite(x)); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
  return exp.values.map((value) => {
    const bs = history.filter((b) => b.experiment?.id === exp.id && b.experiment.value === value && counts(b));
    const sum = (b) => b.summary || {};
    const sec = (mmss) => { if (!mmss) return null; const [m, s] = String(mmss).split(":"); return Number(m) * 60 + Number(s); };
    return {
      value, brews: bs.length,
      rating: avg(bs.map((b) => b.taste?.rating)),
      sweetness: avg(bs.map((b) => b.taste?.sensory?.sweetness)),
      strength: avg(bs.map((b) => b.taste?.sensory?.strength)),
      balance: avg(bs.map((b) => b.taste?.sensory?.balance)),
      dryness: avg(bs.map((b) => b.taste?.sensory?.dryness)),
      drawdownS: avg(bs.map((b) => sum(b).drawdownS)),
      totalTimeS: avg(bs.map((b) => sec(sum(b).totalTime))),
      drinkG: avg(bs.map((b) => sum(b).drinkG)),
    };
  });
}

/** Recompute a stored brew's summary (e.g. after the brewer typed the drink weight in by hand). */
export function resummarise(b, { dripperG = null } = {}) {
  if (!b.points?.length) return b.summary ?? null; // an old brew whose curve wasn't kept
  const pts = (b.points || []).map((p) => ({ t: p.time, g: p.weight }));
  return brewSummary(analyseBrew(pts, { dose: b.dose, planText: b.plan, targetRate: b.targetRate,
    dryAt: b.dryAt ?? null, dripperG: b.dripperG ?? dripperG, drinkG: b.taste?.drinkG ?? null }));
}
