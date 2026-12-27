// Grinder settings: turn a recipe's grind into the number to dial on the brewer's own grinder.
// Pure functions and data, no browser APIs.

export const GRINDERS = [["kultra", "K-Ultra"], ["other", "Other"]];

/**
 * K-Ultra starting points (number.click; 10 clicks per number, 100 per turn, 20 µm burr travel per click).
 * Pour-over 7.0–9.5, start 8.0 for 15 g; Chemex 7.5; AeroPress 7.0; French press 10.0; espresso 3.0.
 * Source: 1Zpresso's adjustment table and Beean's K-Ultra guide.
 */
const KULTRA_WORDS = [
  [/espresso/, 3.0],
  [/very coarse|french press|cold brew/, 10.0],
  [/medium[- ]coarse/, 9.0],
  [/coarse/, 9.5],
  [/very fine|extra fine/, 7.0],
  [/medium[- ]fine/, 7.5],
  [/fine/, 7.0],
  [/medium/, 8.0],
];
const KULTRA_DRIPPER = { chemex: 7.5, v60: 8.0, alpha: 7.5, kalita: 8.0, origami: 8.0, switch: 8.0, april: 8.0, orea: 8.0, melitta: 8.0, other: 8.0 };
const fmt = (x) => (Math.round(x * 10) / 10).toFixed(1);

/** A K-Ultra setting from what someone typed: "8.1", "0.8.1" (turns.number.click), "1.0.2", "81 clicks". null if it isn't one. */
export function parseKUltra(text) {
  const t = String(text ?? "").trim().toLowerCase();
  let m = t.match(/^(\d)\.(\d)\.(\d)$/);
  if (m) return Number(m[1]) * 10 + Number(m[2]) + Number(m[3]) / 10;
  m = t.match(/^(\d{1,3})\s*clicks?$/);
  if (m) return Number(m[1]) / 10;
  m = t.match(/^(?:k-?ultra\s*)?(\d{1,2}(?:\.\d)?)$/);
  if (m && Number(m[1]) <= 30) return Number(m[1]);
  return null;
}

/**
 * A K-Ultra number inside a sentence: "medium-coarse; K-Ultra ~7.6 (est.)" → 7.6, "K-Ultra 7.8-8.2" → 8.0 (the middle).
 * Only a number right after "K-Ultra" counts, and one cut off by a length limit ("K-Ultra estimate 7.") doesn't.
 */
export function kultraInText(text) {
  const m = String(text ?? "").match(/k-?ultra[^\d.,;]{0,12}(\d{1,2}\.\d|\d{1,2}(?![\d.]))(?!\s*(?:full|turn|rotation|click))(?:\s*[-–]\s*(\d{1,2}(?:\.\d)?))?/i);
  if (!m) return null;
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
  return a >= 1 && b >= a && b <= 30 ? Math.round((a + b) / 2 * 10) / 10 : null;
}

/**
 * The setting to dial for a recipe.
 * Returns { setting: "8.0", exact, why } or null (grinder "other", or nothing to go on).
 * - exact: the recipe gives a K-Ultra number (recipe.grindKU, or a grind typed as one).
 * - otherwise an estimate from the recipe's words ("medium-fine"…) or its dripper, nudged by roast:
 *   light roasts finer, dark roasts coarser (half a number).
 */
export function grinderSetting(recipe, { grinder = "kultra", roastLevel = "" } = {}) {
  if (grinder !== "kultra" || !recipe) return null;
  const adj = Number(recipe.grindAdjust) || 0; // a scaled recipe: coarser for a deeper bed
  const adjWhy = adj ? `, ${adj > 0 ? "+" : ""}${fmt(adj)} for the ${adj > 0 ? "deeper" : "shallower"} bed` : "";
  const exact = parseKUltra(recipe.grindKU) ?? parseKUltra(recipe.grind);
  if (exact != null) return { setting: fmt(exact + adj), exact: !adj, why: `from the recipe${adjWhy}` };
  const inText = kultraInText(recipe.grindKU) ?? kultraInText(recipe.grind);
  if (inText != null) return { setting: fmt(inText + adj), exact: false, why: `from the recipe's “${recipe.grind || recipe.grindKU}”${adjWhy}` };
  const words = String(recipe.grind || "").toLowerCase();
  const hit = KULTRA_WORDS.find(([re]) => re.test(words));
  let x = hit ? hit[1] : KULTRA_DRIPPER[recipe.dripper] ?? 8.0;
  const why = [hit ? `estimated from “${recipe.grind}”` : "estimated: usual start for this dripper"];
  const roast = String(roastLevel).toLowerCase();
  if (/light/.test(roast) && !/medium/.test(roast)) { x -= 0.5; why.push("½ number finer for a light roast"); }
  else if (/dark/.test(roast)) { x += 0.5; why.push("½ number coarser for a dark roast"); }
  return { setting: fmt(x + adj), exact: false, why: why.join(", ") + adjWhy };
}

/** How to read a K-Ultra number on the dial: 8.1 → "number 8, click 1"; 10.2 → "one full turn, then number 0, click 2". */
export function kultraDial(setting) {
  const clicks = Math.round(Number(setting) * 10);
  if (!Number.isFinite(clicks)) return "";
  const turns = Math.floor(clicks / 100), num = Math.floor((clicks % 100) / 10), click = clicks % 10;
  return `${turns ? `${turns === 1 ? "one full turn" : `${turns} full turns`}, then ` : ""}number ${num}${click ? `, click ${click}` : ""}`;
}
