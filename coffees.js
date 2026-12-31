// The beans library: one record per bag, read from photos of the label, linked to brews.
// Pure functions and data, no browser APIs.

/** The fields of a coffee, in the order the form shows them. */
export const COFFEE_FIELDS = [
  ["roaster", "Roaster"], ["name", "Coffee"], ["country", "Country"], ["region", "Region"],
  ["farm", "Farm / producer / station"], ["altitude", "Altitude"], ["variety", "Variety"], ["process", "Process"],
  ["roastLevel", "Roast level"], ["roastDate", "Roast date"], ["tastingNotes", "Roaster's tasting notes"],
  ["weightG", "Bag size (g)"], ["price", "Price"],
];

const str = { type: "string" };
/** What Claude returns after reading a bag. Unknown fields come back as "" rather than guessed. */
export const LABEL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...COFFEE_FIELDS.map(([k]) => k), "otherText", "startingPoint"],
  properties: { ...Object.fromEntries(COFFEE_FIELDS.map(([k]) => [k, str])), otherText: str, startingPoint: str },
};

export const LABEL_SYSTEM = `You read photos of specialty coffee bags and labels and extract the facts printed on them.
- Copy what is printed; never guess. If a field isn't visible, return "" for it.
- roastDate as YYYY-MM-DD when a roast date is printed (read the label's own date format carefully; if day and month are ambiguous, prefer the roaster's country convention and mention the ambiguity in otherText). A "best before" date is not a roast date: put it in otherText.
- altitude as printed (e.g. "1,900–2,100 masl"). weightG as a number of grams in a string, e.g. "250".
- otherText: anything else useful that is printed (harvest, lot, best before, brew recipe on the bag), short.
- startingPoint: one or two sentences with a starting recipe for this coffee on the brewer's gear (from the profile), based on its origin, process and roast: water temperature, ratio, grind direction. Mark it as a starting point, not a verdict.
- Reply in the language of the brewer's profile, or English.`;

/** Whole days from the roast date to `now` (null when there is no usable roast date). */
export function daysOffRoast(roastDate, now = new Date()) {
  const m = String(roastDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - d) / 86400000);
  return days >= 0 && days < 3650 ? days : null;
}

/** A plain-language freshness note for light roasts. */
export function restNote(days) {
  if (days == null) return "";
  if (days < 5) return "very fresh: may taste sharp and bloom a lot; often better after a week";
  if (days <= 35) return "in its usual best window";
  if (days <= 60) return "getting older: flavours fade; try a little finer or hotter";
  return "old: expect a flatter cup";
}

export const coffeeTitle = (c) => [c.roaster, c.name].filter(Boolean).join(" · ") || "Unnamed coffee";

/** Per coffee: brews, average and best rating, and the recipe of the best one. history is newest first. */
export function coffeeStats(coffee, history) {
  const bs = history.filter((b) => b.coffeeId === coffee.id);
  const rated = bs.filter((b) => b.taste?.rating && !b.creative); // a mixed drink's rating isn't the coffee's
  const best = rated.reduce((a, b) => (!a || b.taste.rating > a.taste.rating ? b : a), null);
  return {
    brews: bs.length,
    avgRating: rated.length ? Math.round(rated.reduce((s, b) => s + b.taste.rating, 0) / rated.length * 10) / 10 : null,
    best: best && { rating: best.taste.rating, date: (best.date || "").slice(0, 10), plan: best.plan, dose: best.dose,
      grind: best.taste.grind || "", waterC: best.taste.waterC ?? null, targetRate: best.targetRate ?? null },
  };
}

/** The coffee as the coach sees it: facts plus freshness, no photo. */
export function coffeeForCoach(c, now = new Date()) {
  if (!c) return null;
  const out = {};
  for (const [k] of COFFEE_FIELDS) if (c[k]) out[k] = c[k];
  const d = daysOffRoast(c.roastDate, now);
  if (d != null) out.daysOffRoast = d;
  if (c.opened) out.opened = c.opened;
  return out;
}

/** Turn what Claude read into a coffee record (keeping the id, photo and status of an existing one). */
export function mergeLabel(existing, read) {
  const c = { ...(existing || {}) };
  for (const [k] of COFFEE_FIELDS) if (read[k] && String(read[k]).trim()) c[k] = String(read[k]).trim();
  if (read.otherText) c.otherText = read.otherText;
  if (read.startingPoint) c.startingPoint = read.startingPoint;
  return c;
}
