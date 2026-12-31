// The new app's thinking, without a screen: which recipe to suggest, what will be brewed, and the step editor.
// Pure functions, no browser APIs, so they can be tested in Node.
import { parsePlan, parseTime } from "./protocol.js";
import { planFromSteps, pourSteps, withHolds, withEditedPlan, scaleRecipe } from "./guide.js";
import { recipeFromCoaching, onDripper } from "./recipes.js";
import { timelineOf, mm } from "./steps.js";
import { DEFAULT_PLAN } from "./coach.js";

export const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
/** A brew that may be compared, averaged or learned from. */
/** Counts towards your results: finished, your own gear, and drunk as plain coffee. */
export const good = (b) => !b.guest && !b.creative && b.early == null;
export const usual = (dripper = "v60") => ({ id: null, name: "The app's default plan", dripper, plan: DEFAULT_PLAN, doseG: 20, waterC: 93, grind: "", cues: [], notes: "Five even pours. A safe start for any coffee." });

/** Which recipe for which bean (recipes/plan-by-bean.md in the coach's repository), by process or roast. Names as in the library,
 *  the first one found wins. A number is the kettle for that bean, where the recipe itself is a general one. */
const MINE = [/^My default V60, paced/, /^My default/, /^Classic pulse/], FOUR6 = /^4:6 method/, FLAT = /^Flat-bottom pulses/, ONE = /One and Done/;
const FIT = {
  anaerobic: { v60: [/Nagasaki 7-pour/], switch: [/Thoughtful Coffee long steep/], kalita: [/SUMO full-drain/], alpha: [ONE, 90] },
  honey: { v60: [FOUR6, 92], switch: [/Kasuya New Hybrid/], kalita: [/Pull & Pour honey/], alpha: [ONE, 92] },
  natural: { v60: MINE, switch: [/Boen closed-open-closed/], kalita: [/Goldsworthy strong/], alpha: [ONE, 92] },
  washed: { v60: MINE, switch: [/Hope concentrate/], kalita: [/Wallgren one slow pour/, FLAT], alpha: [ONE, 94] },
  medium: { v60: [FOUR6, 88], switch: [/Wibawa double immersion/], kalita: [FLAT, 88], alpha: [ONE, 90] },
  dark: { v60: [/COFFEESHOP dark/], switch: [/^Switch: full immersion/, 85], kalita: [/Alex Smith/, 90] },
};
/** Which dripper suits which bean, best first, and why. A starting point only: your own ratings outweigh it. */
const RANK = {
  anaerobic: [["v60", "Small, cooling pours keep strong fruit clean."], ["switch", "A still steep softens sharp, fermented flavours."], ["kalita", "Slow, separate pours keep the fruit under control."], ["alpha", "Small and quick, so the fruit stays bright."]],
  honey: [["switch", "A short, cooler steep brings out honey sweetness and body."], ["kalita", "Gentle pours give an even, sweet cup."], ["v60", "Equal pours build sweetness."], ["alpha", "Quick and clear, with a little more body than a V60."]],
  natural: [["switch", "The steep brings out sweetness without stirring up the dust that tastes dry."], ["v60", "Shows the fruit and flowers clearly."], ["kalita", "A strong, fruity cup with more body."], ["alpha", "Quick and clear, with a little more body than a V60."]],
  washed: [["v60", "Best at showing a washed coffee's clarity and acidity."], ["alpha", "Clear like a V60, with a little more body."], ["kalita", "Even and forgiving, a little rounder."], ["switch", "A short steep takes the sweetness and leaves the bitterness."]],
  medium: [["kalita", "Even and forgiving, and it suits rounder flavours."], ["v60", "Equal pours at a lower temperature keep it sweet."], ["switch", "A cool first steep is gentle on this roast."], ["alpha", "A quick brew limits bitterness."]],
  dark: [["v60", "Cooler water and a short brew limit bitterness."], ["switch", "A cool, still steep keeps harshness down."], ["kalita", "Few, slow pours limit bitterness."]],
};
/** The process isn't known: close together, so variety and origin decide. */
const ANY = [["v60", "Clear and bright. Add the process for a better match."], ["alpha", "Clear, with a little more body. Add the process for a better match."], ["kalita", "Even, round and forgiving. Add the process for a better match."], ["switch", "A still, gentle steep. Add the process for a better match."]];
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
/** published: the app's own recipe feed, for a match that isn't in the library yet (it then has no id, but a key). */
export function fitRecipe(c, dripper, recipes, { kalita = "", published = [] } = {}) {
  const fit = FIT[beanKind(c)]?.[dripper] || [], res = fit.filter((x) => x instanceof RegExp), general = fit === MINE || fit.some((x) => typeof x === "number") || res.includes(FLAT);
  for (const list of [recipes, published]) for (const re of res) {
    const r = list.find((x) => onDripper(x, dripper) && re.test(x.name) && !/\(adapted\)$/.test(x.name) && kalitaOk(x, kalita));
    if (!r) continue;
    const base = fit.find((x) => typeof x === "number") || r.waterC;
    return { ...r, dripper, waterC: general && base ? base + beanTraits(c).heat : base }; // a recipe written for this bean keeps its author's temperature
  }
  return null;
}

// How far from the equator a country grows its coffee: 0 is within 5 degrees, 2 is beyond 15. World Coffee Research counts coffee as
// high-grown above 1600, 1300 and 1000 m in those bands.
const NEAR = /kenya|rwanda|burundi|uganda|ecuador|colombia|sumatra|indonesia|肯尼亚|卢旺达|布隆迪|乌干达|厄瓜多尔|哥伦比亚|印尼|印度尼西亚|苏门答腊/i,
  FAR = /china|yunnan|hainan|taiwan|brazil|brasil|mexico|hawaii|jamaica|dominican|cuba|haiti|nepal|thailand|myanmar|laos|中国|云南|海南|台湾|巴西|墨西哥|夏威夷|牙买加|多米尼加|古巴|尼泊尔|泰国|缅甸|老挝/i;
/** Metres from "1,900–2,100 masl", "1931-2040", "1600+" or "5,900 ft": the middle of the range, or null. */
export function altitudeM(text) {
  const t = String(text ?? "").replace(/(\d)[,.](\d{3})(?!\d)/g, "$1$2"), feet = /\bft\b|feet|英尺/i.test(t);
  const n = (t.match(/\d{3,5}/g) || []).map((x) => Number(x) * (feet ? 0.3048 : 1)).filter((x) => x >= 300 && x <= 3000).slice(0, 2);
  return n.length ? Math.round(n.reduce((x, y) => x + y, 0) / n.length) : null;
}
// Small nudges to the dripper order, first match only. General knowledge about how these coffees tend to taste, not a rule for every bag.
const VARIETY = [
  [/gesh?a|geisha|瑰夏|sidra|西德拉|sudan rume|苏丹如美|pink bourbon|粉红?波旁/i, { v60: 1, alpha: 0.5 }, "A delicate, floral variety. A clear, fast dripper shows it best."],
  [/\b74\d{3}\b|heirloom|landrace|原生种|kurume|库鲁美|\bdega\b|wolisho/i, { v60: 0.5, alpha: 0.25 }, "Ethiopian varieties tend to be floral and light. A clear dripper suits them."],
  [/\bsl ?-?(28|34)\b/i, { v60: 0.5, alpha: 0.25 }, "SL28 and SL34 are known for bright, juicy acidity, which a clear dripper shows."],
  [/pacamara|帕卡[玛马]拉|maragog|象豆/i, { kalita: 0.5, switch: 0.5 }, "Very large beans can grind unevenly. A flat bed or a steep evens that out."],
  [/catimor|卡[蒂帝]姆|castillo|卡斯蒂|sarchimor|ruiru|batian|robusta|罗布斯塔/i, { switch: 0.5 }, "This variety can taste a little herbal. A still steep is gentler on it."],
  [/bourbon|波旁|caturra|卡杜拉|catua[ií]|卡杜艾|pacas|帕卡斯|typica|铁皮卡|mundo novo/i, { kalita: 0.5 }, "A balanced, sweet variety, which also suits a rounder cup."],
];
const ORIGIN = [
  [/ethiopia|kenya|rwanda|burundi|panama|埃塞|肯尼亚|卢旺达|布隆迪|巴拿马/i, { v60: 0.5, alpha: 0.25 }, "This origin is often bright and aromatic, which a clear dripper shows."],
  [/brazil|brasil|sumatra|sulawesi|indonesia|\bindia\b|巴西|苏门答腊|苏拉威西|印尼|印度/i, { kalita: 1, switch: 0.5 }, "This origin is often low in acidity and round, which suits the Kalita or a steep."],
];
/** What variety, origin and altitude say: nudges per dripper, degrees for a general recipe, and the notes behind them. Nothing for dark roasts. */
export function beanTraits(c) {
  const out = { nudge: {}, heat: 0, notes: [] }; if (!c || beanKind(c) === "dark") return out;
  const place = `${c.country || ""} ${c.region || ""}`.trim() || c.name || "", variety = c.variety || String(c.name || "").replace(/gesha village|瑰夏村/gi, "");
  for (const [list, text, what] of [[VARIETY, variety, "Variety"], [ORIGIN, place, "Origin"]]) {
    const hit = list.find(([re]) => re.test(text)); if (!hit) continue;
    for (const [d, n] of Object.entries(hit[1])) out.nudge[d] = (out.nudge[d] || 0) + n;
    out.notes.push({ what, text: hit[2] });
  }
  const m = altitudeM(c.altitude);
  if (m) {
    const high = [1600, 1300, 1000][FAR.test(place) ? 2 : NEAR.test(place) ? 0 : 1];
    if (m > high) { out.heat = 1; out.notes.push({ what: "Altitude", text: `High-grown for where it comes from, so the beans are dense. General recipes start 1 °C hotter.` }); }
    else if (m < high - 400) { out.heat = -2; out.notes.push({ what: "Altitude", text: `Low-grown for where it comes from, so the beans are softer. General recipes start 2 °C cooler.` }); }
  }
  return out;
}

/**
 * Your drippers for this coffee, best first: [{ dripper, why, own }]. It starts from the bean (process and roast), variety and origin nudge it, then
 * your ratings move it: this coffee's own cups count most, then two or more cups of the same kind of coffee, and a dry or bitter last cup favours a
 * still steep. hasFit(dripper): is there a recipe for this kind of coffee? Without one it drops, and says so. Empty when there is nothing to go on.
 */
export function recommend({ coffee, history, drippers = ["v60", "switch", "kalita", "alpha"], kindOf = () => "", hasFit = () => true }) {
  const kind = beanKind(coffee), traits = beanTraits(coffee), rated = history.filter((b) => good(b) && b.taste?.rating > 0), mine = rated.filter((b) => b.coffeeId === coffee?.id);
  const rank = RANK[kind] || (traits.notes.some((x) => x.what !== "Altitude") ? ANY : []);
  if (!coffee || (!rank.length && !mine.length)) return [];
  const last = mine[0], harsh = last && (last.dripper || "v60") !== "switch" && last.taste.rating < 8 && (last.taste.sensory?.dryness >= 4 || last.taste.sensory?.balance >= 2);
  return drippers.map((d) => {
    const i = rank.findIndex(([k]) => k === d), on = (l) => l.filter((b) => (b.dripper || "v60") === d).map((b) => b.taste.rating);
    let score = i < 0 ? -1 : (rank === ANY ? 1 - i / 4 : 3 - i) + (traits.nudge[d] || 0), why = i < 0 ? "" : rank[i][1], own = null;
    const here = on(mine), alike = kind ? on(rated.filter((b) => b.coffeeId !== coffee.id && kindOf(b) === kind)) : [];
    if (alike.length > 1) { const a = alike.reduce((x, y) => x + y, 0) / alike.length; score += a - 7; if (a >= 7.5) why = `Your other ${kind} coffees average ${a.toFixed(1)}/10 on it.`; }
    if (harsh && d === "switch") { score += 1.5; why = `Your last cup was ${last.taste.sensory.dryness >= 4 ? "dry" : "bitter"}. A still steep is gentler.`; }
    if (kind && i >= 0 && !hasFit(d)) { score -= 2; why = `No recipe for ${kind} coffee on it yet, so this is a general one.`; }
    // a cup you liked is proof; a dripper you haven't tried is only a guess
    if (here.length) { own = Math.max(...here); score += (own - 7) * 1.5 + (own >= 7 ? 1 : 0); why = own >= 7 ? `Your best cup of this coffee on it: ${own}/10.` : `Your best cup on it so far: ${own}/10.`; }
    return { dripper: d, why, own, score };
  }).filter((x) => x.why).sort((x, y) => y.score - x.score);
}

const norm = (p) => pourSteps(p || "").map((x) => `${x.startAt}-${x.endBy}=${x.to}`).join();
/** The plan the guide really follows: the pour windows, or the plan with the waits its cues imply. */
export const guidePlan = (r) => (r.steps?.length ? planFromSteps(r.steps) : withHolds(r.plan, r.cues));
const samePlan = (r, plan) => norm(guidePlan(r)) === norm(plan) || norm(r.plan) === norm(plan);

/** The recipe a stored brew followed: the one in the library when its plan matches, else what the brew itself kept. */
export function recipeOf(b, recipes) {
  const lib = recipes.find((r) => r.id === b.recipeId);
  if (lib && samePlan(lib, b.plan)) return { ...lib, dripper: b.dripper || lib.dripper, doseG: b.dose || lib.doseG };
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
export function suggest({ coffee, dripper, recipes, history, exp = null, expValue = null, kalita = "", published = [], from = null, grindOf = () => "" }) {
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
  const fit = fitRecipe(coffee, dripper, recipes, { kalita, published });
  if (b) { const r = recipeOf(b, recipes); return { kind: "last", r, dose: b.dose || r.doseG, grind: grindOf(b), waterC: b.taste?.waterC || b.setup?.waterC || r.waterC, from: b, fit }; }
  if (fit) return { kind: "bean", r: fit, fit };
  const list = recipes.filter((r) => onDripper(r, dripper) && kalitaOk(r, kalita)).map((r) => (r.dripper === dripper ? r : { ...r, dripper }));
  const lastUsed = history.filter((x) => (x.dripper || "v60") === dripper && good(x)).map((x) => list.find((r) => r.id === x.recipeId)).find(Boolean);
  const start = { v60: /^My default/, switch: /safety valve/, kalita: /Flat-bottom pulses/, alpha: ONE }[dripper];
  return { kind: "usual", r: lastUsed || list.find((r) => start?.test(r.name)) || list[0] || (dripper === "alpha" ? atDose(usual(dripper), 15) : usual(dripper)) };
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
