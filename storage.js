// Keeping the logbook: history that grows past 30 brews, and a backup file of everything.
// Pure functions and data, no browser APIs.

export const BACKUP_APP = "pourover-coach-backup";
export const MAX_BREWS = 500;

/** Thin a brew's curve to about one point every `everyS` seconds (keeps the first and last point). */
export function thinPoints(points, everyS) {
  if (!Array.isArray(points) || points.length < 3 || !everyS) return points || [];
  const out = [points[0]];
  let next = (points[0].time ?? 0) + everyS;
  for (let i = 1; i < points.length - 1; i++) {
    if ((points[i].time ?? 0) >= next) { out.push(points[i]); next = points[i].time + everyS; }
  }
  out.push(points.at(-1));
  return out;
}

/**
 * Ways to store the history, from most to least detailed. The newest brews keep their full curve,
 * older ones a thinned curve, and the oldest only their summary, tasting and coaching.
 */
export const TIERS = [
  { full: 60, thinS: 1, keepCurve: MAX_BREWS },
  { full: 30, thinS: 2, keepCurve: 150 },
  { full: 15, thinS: 4, keepCurve: 60 },
  { full: 5, thinS: 5, keepCurve: 20 },
];

/** The history (newest first) as stored under one tier. Brews with no curve keep their summary. */
export function compactHistory(h, tier) {
  return h.slice(0, MAX_BREWS).map((b, i) => {
    if (i < tier.full || !b.points?.length) return b;
    if (i >= tier.keepCurve) return { ...b, points: [], curveDropped: true };
    return { ...b, points: thinPoints(b.points, tier.thinS), curveThinned: tier.thinS };
  });
}

/** The final weight of a stored brew, with or without its curve. */
export function brewTotal(b) {
  if (b.points?.length) return Math.max(0, ...b.points.map((p) => p.weight));
  return b.summary?.finalWeightG ?? 0;
}

/** Everything worth keeping, in one file. The API key is never included. */
export function buildBackup({ history, coffees, recipes, experiment, profile, settings, practice }, now = new Date()) {
  return {
    app: BACKUP_APP, format: 1, createdAt: now.toISOString(),
    history: history || [], coffees: coffees || [], recipes: recipes || [],
    experiment: experiment || null, profile: profile || "", settings: settings || null, practice: practice || [],
  };
}

const idOf = (b) => b.id || b.date;
/** Merge a list into another by key: what's already on the phone wins, new items are added. */
function mergeBy(mine, theirs, key) {
  const have = new Set(mine.map(key));
  const added = (theirs || []).filter((x) => x && key(x) && !have.has(key(x)));
  return { list: [...mine, ...added], added: added.length };
}

/**
 * Check a backup file and work out what restoring it would add. Never removes anything on the phone.
 * Throws an Error (shown to the brewer) when the file isn't a backup.
 */
export function planRestore(current, backup) {
  if (!backup || backup.app !== BACKUP_APP || !Array.isArray(backup.history)) throw new Error("That file isn't a Pour-Over Coach backup.");
  const ok = (x) => x && typeof x === "object";
  const h = mergeBy(current.history || [], backup.history.filter((b) => ok(b) && typeof b.date === "string"), idOf);
  h.list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const c = mergeBy(current.coffees || [], (backup.coffees || []).filter(ok), (x) => x.id);
  const r = mergeBy(current.recipes || [], (backup.recipes || []).filter((x) => ok(x) && x.plan), (x) => x.id);
  const p = mergeBy(current.practice || [], (backup.practice || []).filter(ok), (x) => x.id);
  p.list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return {
    history: h.list, coffees: c.list, recipes: r.list, practice: p.list,
    // the profile and experiment only come back when the phone has none
    profile: current.profile || (typeof backup.profile === "string" ? backup.profile.slice(0, 2000) : ""),
    experiment: current.experiment || (ok(backup.experiment) ? backup.experiment : null),
    added: { brews: h.added, coffees: c.added, recipes: r.added, practice: p.added },
    createdAt: backup.createdAt || "",
  };
}

/** Brews made since the last backup (an ISO date, or null for never), and whether to nudge (every 10). */
export function backupDue(history, lastBackupAt) {
  const since = history.filter((b) => !lastBackupAt || String(b.date) > lastBackupAt).length;
  return { since, nudge: since >= 10 };
}
