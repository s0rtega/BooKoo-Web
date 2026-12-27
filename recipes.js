// The recipe library: recipes grouped by dripper, shared and imported as links (#recipe=…).
// Pure functions and data, no browser APIs (base64 is done by the caller-agnostic helpers below).
import { parsePlan, parseTime } from "./protocol.js";

export const DRIPPERS = [
  ["v60", "Hario V60"], ["alpha", "V60 Alpha 01"], ["switch", "Hario Switch"], ["kalita", "Kalita Wave"], ["origami", "Origami"],
  ["chemex", "Chemex"], ["april", "April"], ["orea", "Orea"], ["melitta", "Melitta / cone"], ["other", "Other"],
];
/** Is this recipe for this dripper? The Alpha is a V60 01, so V60 recipes that name it count for both. */
export const onDripper = (r, d) => r.dripper === d || (d === "alpha" && r.dripper === "v60" && /\balpha\b/i.test(r.name));
export const dripperName = (k) => (DRIPPERS.find(([id]) => id === k) || [null, k || "Other"])[1];

/** Map a free-text dripper ("Hario V60 02", "switch") onto one of DRIPPERS. */
export function dripperKey(text) {
  const t = String(text || "").toLowerCase();
  for (const [k, name] of DRIPPERS) if (t === k || t === name.toLowerCase()) return k;
  if (/switch/.test(t)) return "switch";
  if (/\balpha\b/.test(t)) return "alpha";
  if (/v-?60/.test(t)) return "v60";
  if (/kalita|wave/.test(t)) return "kalita";
  for (const k of ["origami", "chemex", "april", "orea", "melitta"]) if (t.includes(k)) return k;
  return "other";
}

const clip = (s, n) => String(s ?? "").trim().slice(0, n);
const num = (x, lo, hi) => { const v = Number(x); return Number.isFinite(v) && v >= lo && v <= hi ? v : null; };

/**
 * Check and tidy a recipe from anywhere (a link, the coach, the form). Throws an Error saying what's wrong.
 * Only known fields survive, strings are length-limited, numbers range-checked: a link can't inject anything else.
 */
export function normalizeRecipe(r) {
  if (!r || typeof r !== "object") throw new Error("Not a recipe.");
  const plan = clip(r.plan, 300);
  const parts = plan.split(",").filter((x) => x.trim()).length;
  if (!parts || parsePlan(plan).length !== parts) throw new Error(`The recipe "${clip(r.name, 60) || "?"}" has an invalid plan: use m:ss=grams, up to 60 minutes and 5000 g.`);
  const cues = Array.isArray(r.cues) ? r.cues.slice(0, 20)
    .map((c) => ({ at: clip(c?.at, 8), say: clip(c?.say, 120) }))
    .filter((c) => Number.isFinite(parseTime(c.at)) && c.say) : [];
  // pour windows: when each pour starts, when it must be finished, to how many grams, how fast and where
  let prevEnd = -1, prevG = -1;
  const steps = Array.isArray(r.steps) ? r.steps.slice(0, 20).map((s) => ({
    start: clip(s?.start, 8), end: clip(s?.end, 8), toG: num(s?.toG, 1, 5000),
    rateGs: num(s?.rateGs, 0.5, 20), where: clip(s?.where, 80),
  })).filter((s) => {
    const a = parseTime(s.start), b = parseTime(s.end);
    const ok = Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > a && b <= 3600 && a >= prevEnd - 0.01 && s.toG > prevG;
    if (ok) { prevEnd = b; prevG = s.toG; }
    return ok;
  }) : [];
  return {
    id: clip(r.id, 60) || `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: clip(r.name, 80) || "Untitled recipe",
    dripper: dripperKey(r.dripper),
    plan,
    doseG: num(r.doseG ?? r.dose, 1, 100),
    waterC: num(r.waterC, 60, 100),
    grind: clip(r.grind, 40),
    grindKU: clip(r.grindKU, 10),
    grindAdjust: num(r.grindAdjust, -3, 3) || 0,
    pourRateGs: num(r.pourRateGs ?? r.targetRate, 0.5, 20),
    cues,
    ...(steps.length ? { steps } : {}),
    notes: clip(r.notes, 1000),
    source: clip(r.source, 60),
    coffeeId: clip(r.coffeeId, 60) || null,
    createdAt: clip(r.createdAt, 30) || new Date().toISOString(),
  };
}

/** Total water and ratio, from the plan's last checkpoint. */
export function recipeWater(r) {
  const last = parsePlan(r.plan).at(-1);
  return last ? { waterG: last.g, ratio: r.doseG ? Math.round(last.g / r.doseG * 10) / 10 : null, timeS: last.t } : null;
}

// base64url of UTF-8 JSON, in both Node and the browser
const toB64u = (s) => {
  const bytes = new TextEncoder().encode(s);
  let bin = ""; for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64u = (s) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

const SHARE_KEYS = ["name", "dripper", "plan", "doseG", "waterC", "grind", "grindKU", "grindAdjust", "pourRateGs", "cues", "steps", "notes", "source"];
/** A link that adds these recipes to the app. One recipe or several. */
export function recipeLink(recipes, base) {
  const list = (Array.isArray(recipes) ? recipes : [recipes]).map((r) => {
    const o = {};
    for (const k of SHARE_KEYS) if (r[k] != null && r[k] !== "" && !(Array.isArray(r[k]) && !r[k].length)) o[k] = r[k];
    return o;
  });
  return `${base}#recipe=${toB64u(JSON.stringify(list.length === 1 ? list[0] : list))}`;
}

/** The recipes in a location hash like "#recipe=…" ([] when there is none). Throws if the link is damaged. */
export function recipesFromHash(hash) {
  const m = String(hash || "").match(/^#recipes?=([A-Za-z0-9_-]+)/);
  if (!m) return [];
  let data;
  try { data = JSON.parse(fromB64u(m[1])); } catch { throw new Error("That recipe link is incomplete or damaged. Ask for it again."); }
  // ids come from this phone, never from a link
  return (Array.isArray(data) ? data : [data]).slice(0, 30).map((r) => normalizeRecipe({ ...r, id: null, coffeeId: null, createdAt: null }));
}

/** A recipe from the coach's next recipe. */
export function recipeFromCoaching(c, { dripper, coffeeName = "" } = {}) {
  const nr = c?.nextRecipe || {};
  return normalizeRecipe({ name: `${coffeeName ? `${coffeeName}: ` : ""}${c?.oneChange?.change || "Coach's next recipe"}`.slice(0, 80),
    dripper, plan: nr.plan, doseG: nr.doseG, waterC: nr.waterC, grind: nr.grind, pourRateGs: nr.pourRateGs > 0 ? nr.pourRateGs : null,
    cues: c?.cues, notes: nr.notes, source: "In-app coach" });
}

/** Group recipes by dripper, in DRIPPERS order, newest first inside each group. */
export function byDripper(recipes) {
  return DRIPPERS.map(([k, name]) => ({ key: k, name, recipes: recipes.filter((r) => r.dripper === k)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) })).filter((g) => g.recipes.length);
}
