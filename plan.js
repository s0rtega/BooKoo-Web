// The new app's thinking, without a screen: which recipe to suggest, what will be brewed, and the step editor.
// Pure functions, no browser APIs, so they can be tested in Node.
import { parsePlan, parseTime } from "./protocol.js";
import { planFromSteps, pourSteps, withHolds, withEditedPlan, scaleRecipe } from "./guide.js";
import { recipeFromCoaching } from "./recipes.js";
import { timelineOf, mm } from "./steps.js";
import { DEFAULT_PLAN } from "./coach.js";

export const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
/** A brew that may be compared, averaged or learned from. */
export const good = (b) => !b.guest && b.early == null;
export const usual = (dripper = "v60") => ({ id: null, name: "The app's default plan", dripper, plan: DEFAULT_PLAN, doseG: 20, waterC: 93, grind: "", cues: [], notes: "Five even pours. A safe start for any coffee." });

/** Which recipe for which bean (recipes/plan-by-bean.md in the coach's repository), by process or roast. Names as in the library. */
const FIT = {
  anaerobic: { v60: /Nagasaki 7-pour/, switch: /Thoughtful Coffee long steep/, kalita: /SUMO full-drain/ },
  honey: { switch: /Kasuya New Hybrid/, kalita: /Pull & Pour honey/ },
  natural: { switch: /Boen closed-open-closed/, kalita: /Goldsworthy strong/ },
  washed: { switch: /Hope concentrate/, kalita: /Wallgren one slow pour/ },
  dark: { v60: /COFFEESHOP dark/, kalita: /Alex Smith/ },
  medium: { switch: /Wibawa double immersion/ },
};
export function beanKind(c) {
  const p = `${c?.process || ""}`.toLowerCase(), r = `${c?.roastLevel || ""}`.toLowerCase();
  if (/dark|深/.test(r)) return "dark";
  if (/^medium$|^中烘/.test(r)) return "medium";
  if (/anaerob|carbonic|ferment|infus|thermal|厌氧|发酵/.test(p)) return "anaerobic";
  if (/honey|蜜/.test(p)) return "honey";
  if (/natural|日晒/.test(p)) return "natural";
  if (/wash|水洗/.test(p)) return "washed";
  return "";
}
/** A Kalita recipe written for the size you don't have doesn't fit. */
const kalitaOk = (r, size) => !size || !/Kalita 1[58]5/.test(r.name) || r.name.includes(size);
export function fitRecipe(c, dripper, recipes, { kalita = "" } = {}) {
  const re = FIT[beanKind(c)]?.[dripper];
  return (re && recipes.find((r) => r.dripper === dripper && re.test(r.name) && !/\(adapted\)$/.test(r.name) && kalitaOk(r, kalita))) || null;
}

const norm = (p) => pourSteps(p || "").map((x) => `${x.startAt}-${x.endBy}=${x.to}`).join();
/** The plan the guide really follows: the pour windows, or the plan with the waits its cues imply. */
export const guidePlan = (r) => (r.steps?.length ? planFromSteps(r.steps) : withHolds(r.plan, r.cues));
const samePlan = (r, plan) => norm(guidePlan(r)) === norm(plan) || norm(r.plan) === norm(plan);

/** The recipe a stored brew followed: the one in the library when its plan matches, else what the brew itself kept. */
export function recipeOf(b, recipes) {
  const lib = recipes.find((r) => r.id === b.recipeId);
  if (lib && samePlan(lib, b.plan)) return { ...lib, doseG: b.dose || lib.doseG };
  return { ...usual(b.dripper || "v60"), ...(lib || {}), notes: lib?.notes || "", name: lib?.name || b.setup?.recipeName || "Plan without a saved recipe", dripper: b.dripper || lib?.dripper || "v60",
    plan: b.plan || lib?.plan || DEFAULT_PLAN, steps: b.steps || undefined, cues: b.setup?.cues || lib?.cues || [], doseG: b.dose || lib?.doseG || 20, waterC: b.taste?.waterC || b.setup?.waterC || lib?.waterC || null };
}

/** The coach's next recipe as one the guide can follow. Valve, kettle and swirl steps stay when the pours stay. */
export function coachedRecipe(b, recipes) {
  const c = b.coaching, nr = c?.nextRecipe; if (!nr?.plan || !pourSteps(nr.plan).length) return null;
  const was = recipeOf(b, recipes), more = { doseG: nr.doseG > 0 ? nr.doseG : was.doseG, waterC: nr.waterC > 0 ? nr.waterC : was.waterC };
  if (nr.pourRateGs > 0) more.pourRateGs = nr.pourRateGs;
  if (samePlan(was, nr.plan)) return { ...was, ...more };
  if (pourSteps(nr.plan).length === pourSteps(was.plan).length) return { ...withEditedPlan(was, nr.plan), ...more, id: null, name: `${was.name.replace(/ \(coach's change\)$/, "")} (coach's change)`, basedOn: was.name };
  try { return { ...recipeFromCoaching(c, { dripper: b.dripper || "v60" }), id: null, name: `${was.name.replace(/ \(coach's change\)$/, "")} (coach's change)`, notes: nr.notes || "", basedOn: was.name }; } catch { return null; }
}

/**
 * What to brew next with this coffee on this dripper, and why, in plain words.
 * An experiment first, then the coach's change from the latest brew, then what you last used, then a match for the bean, then your usual.
 * from: the id of the brew whose coaching you asked to use.
 */
export function suggest({ coffee, dripper, recipes, history, exp = null, expValue = null, kalita = "", from = null, grindOf = () => "" }) {
  const mine = history.filter((b) => (coffee ? b.coffeeId === coffee.id : !b.coffeeId) && (b.dripper || "v60") === dripper && good(b));
  if (exp && !exp.done && coffee && exp.coffeeId === coffee.id && (!exp.dripper || exp.dripper === dripper)) {
    const base = exp.base && recipes.find((r) => r.id === exp.base.recipeId), last = mine.find((b) => b.experiment?.id === exp.id) || mine[0];
    const r = base || (exp.base?.recipe ? { ...exp.base.recipe } : last ? recipeOf(last, recipes) : null);
    if (r) return { kind: "exp", r, dose: exp.base?.dose || r.doseG, grind: exp.base?.grind || grindOf(last), waterC: exp.base?.waterC || r.waterC, value: expValue };
  }
  const b = (from && mine.find((x) => (x.id || x.date) === from)) || mine[0];
  if (b?.coaching) {
    const r = coachedRecipe(b, recipes);
    if (r) return { kind: "coach", r, dose: r.doseG, grind: b.coaching.nextRecipe.grind || "", waterC: r.waterC, why: b.coaching.oneChange?.change || "", from: b };
  }
  const fit = fitRecipe(coffee, dripper, recipes, { kalita });
  if (b) { const r = recipeOf(b, recipes); return { kind: "last", r, dose: b.dose || r.doseG, grind: grindOf(b), waterC: b.taste?.waterC || b.setup?.waterC || r.waterC, from: b, fit }; }
  if (fit) return { kind: "bean", r: fit };
  const list = recipes.filter((r) => r.dripper === dripper && kalitaOk(r, kalita));
  const lastUsed = history.filter((x) => (x.dripper || "v60") === dripper && good(x)).map((x) => list.find((r) => r.id === x.recipeId)).find(Boolean);
  const start = { v60: /^My default/, switch: /safety valve/, kalita: /Flat-bottom pulses/ }[dripper];
  return { kind: "usual", r: lastUsed || list.find((r) => start?.test(r.name)) || list[0] || usual(dripper) };
}

/** A recipe at another dose, for one brew: the water follows (keep: only the coffee changes). The saved recipe isn't touched. */
export function atDose(r, dose, keep = false) {
  if (!r.doseG || Math.abs(dose - r.doseG) < 0.05) return { ...r, doseG: dose || r.doseG };
  if (keep) return { ...r, doseG: dose };
  try { return { ...scaleRecipe(r, dose).recipe, id: r.id, name: r.name, notes: r.notes, grindAdjust: r.grindAdjust }; } catch { return { ...r, doseG: dose }; }
}
/** Bloom water and pour rate experiments change the pours themselves. */
export function withVariable(r, key, value) {
  const v = Number(value), P = timelineOf(r).pours.map((p) => ({ ...p }));
  if (!["bloom", "pourRate"].includes(key) || !(v > 0)) return r;
  if (key === "bloom" && P[1] && v < P[1].to) P[0].to = v;
  if (key === "pourRate") for (const p of P.slice(1)) { p.rate = v; p.end = Math.min(p.at + Math.max(2, (p.to - p.from) / v), P[p.i + 1]?.at ?? 1e9); }
  const steps = P.map((p) => ({ start: mm(p.at), end: mm(p.end), toG: p.to, rateGs: p.rate, where: p.where }));
  return { ...r, steps, plan: planFromSteps(steps), ...(key === "pourRate" ? { pourRateGs: v } : {}) };
}
export const waterOf = (r) => { const t = timelineOf(r); return (t.pours.at(-1)?.to || 0) + (t.bypass?.addG || 0); };
export const ratio = (water, dose) => (dose > 0 ? `1:${(water / dose).toFixed(1).replace(/\.0$/, "")}` : "–");

// ---- the step editor: rows in, pour windows and plain cues out. The cues are what every version of the app reads.
export function editorRows(r) {
  const t = timelineOf(r);
  return { valve: t.start.valve, bypass: t.bypass?.addG || "", rows: t.items.filter((x) => !x.afterPour).map((x) => ({ kind: x.kind, at: mm(x.at), end: x.end ? mm(x.end) : "", to: x.to ?? x.toC ?? "",
    where: x.kind === "pour" ? x.where || "" : "", rate: x.rate || null })) };
}
const ACTION = /valve|swirl|spin|kettle|cool|degree|server|remove the dripper/i, POUR = /\bpour\b|\bbloom\b|spiral|circle/i;
/** Rows back into a recipe's plan, steps and cues. Throws with a plain message when something can't work. */
export function rowsToRecipe({ valve, bypass, rows }, dripper, oldCues = []) {
  const T = (s) => parseTime(String(s ?? "").trim()), all = [...rows].sort((a, b) => T(a.at) - T(b.at)), P = all.filter((x) => x.kind === "pour");
  if (all.some((x) => !Number.isFinite(T(x.at)) || (x.kind === "pour" && !(T(x.end) > T(x.at))))) throw new Error("Times look like 1:30, and each pour finishes after it starts.");
  if (!P.length || P.some((x, i) => !(num(x.to) > (i ? num(P[i - 1].to) : 0)))) throw new Error("Add at least one pour. Each pour's total must be higher than the one before.");
  if (P.some((x, i) => i && T(x.at) < T(P[i - 1].end))) throw new Error("Two pours overlap. Start each one after the last has finished.");
  if (all.some((x) => x.kind === "water" && x.to !== "" && !(num(x.to) >= 60 && num(x.to) <= 100))) throw new Error("Kettle temperatures go from 60 to 100 °C. Leave it empty if the recipe doesn't say.");
  const cues = [];
  if (dripper === "switch" && valve) cues.push({ at: "0:00", say: `Valve ${valve}` });
  for (const x of all) {
    if (x.kind === "pour") cues.push({ at: mm(T(x.at)), say: P[0] === x && P.length > 1 ? `Bloom, pour to ${num(x.to)}` : `Pour to ${num(x.to)}` });
    else if (x.kind === "valve" && dripper === "switch") cues.push({ at: mm(T(x.at)), say: x.to === "open" ? "Open the valve" : "Close the valve" });
    else if (x.kind === "water") cues.push({ at: mm(T(x.at)), say: num(x.to) ? `Kettle to ${num(x.to)} C, use ${num(x.to)} degree water` : "Use cooler water" });
    else if (x.kind === "swirl") cues.push({ at: mm(T(x.at)), say: "Swirl gently" });
    else if (x.kind === "end") cues.push({ at: mm(T(x.at)), say: "Remove the dripper" });
  }
  // the recipe's other remarks ("Aim for the centre") stay
  for (const c of oldCues) if (!ACTION.test(c.say) && !POUR.test(c.say)) cues.push(c);
  if (num(bypass) > 0) cues.push({ at: mm(T(P.at(-1).end) + 60), say: `Add ${Math.round(num(bypass))} grams of water to the server` });
  cues.sort((a, b) => T(a.at) - T(b.at));
  return { plan: P.map((x) => `${mm(T(x.end))}=${num(x.to)}`).join(","), cues: cues.slice(0, 20),
    steps: P.map((x) => ({ start: mm(T(x.at)), end: mm(T(x.end)), toG: num(x.to), rateGs: x.rate || null, where: x.where || "" })) };
}
/** The last time of the plan, for a sanity check in lists. */
export const pouringEnds = (r) => parsePlan(r.plan).at(-1)?.t ?? null;

// ---- recipes published with the app (recipes.json): only offered, never added, changed or deleted by themselves
const sameName = (a, b) => a.dripper === b.dripper && String(a.name).trim().toLowerCase() === String(b.name).trim().toLowerCase();
/** have: keys already in the library (remember them, so a recipe you delete later isn't offered again). fresh: the ones to offer. */
export function feedNews(feed, recipes, done = []) {
  const all = feed.filter((r) => r.key && !done.includes(r.key)), mine = (r) => recipes.some((x) => sameName(x, r) || (x.dripper === r.dripper && x.plan === r.plan && x.doseG === r.doseG));
  return { have: all.filter(mine).map((r) => r.key), fresh: all.filter((r) => !mine(r)) };
}
