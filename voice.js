// Spoken cues as recorded clips (voice/*.m4a), played like the tones through <audio> elements.
// iPhone's speech synthesis (speechSynthesis) starts but stays silent in Bluefy while the camera records,
// and it pauses the camera; recorded clips play like the beeps, which work.

/** The clip for a weight: numbers are recorded every 5 g from 5 to 600. */
export function numberClip(g) {
  const r = Math.min(600, Math.max(5, Math.round(Number(g) / 5) * 5));
  return Number.isFinite(r) ? `n${r}` : null;
}

/** Pour styles with a recording, by their words (case, punctuation and spelling of centre/center ignored). */
const WHERE = {
  "spiral out and back": "w-spiral-out-and-back",
  "centre coin sized circles": "w-centre-coin-sized-circles",
  "spiral out finish in the centre": "w-spiral-out-finish-in-the-centre",
  "middle only": "w-middle-only",
  "centre circles": "w-centre-circles",
  "spiral out": "w-spiral-out",
  "slow circles": "w-slow-circles",
};
const norm = (s) => String(s || "").toLowerCase().replace(/center/g, "centre").replace(/[^a-z]+/g, " ").trim();
export const whereClip = (text) => WHERE[norm(text)] || null;

/**
 * What to say for a pour step: the bloom as it starts, the others while you wait for them.
 *   step: {i, to}; last: is it the last pour; where: the recipe's pour style, if any.
 */
export function stepClips(step, { last = false, where = "" } = {}) {
  const n = numberClip(step.to);
  if (!n) return [];
  const head = step.i === 0 ? "bloom" : last ? "last-pour" : "next-pour";
  return [head, n, whereClip(where)].filter(Boolean);
}

/** Every clip a plan can need, to load (and unlock) them inside the Start tap. */
export function planClips(steps, whereFor = () => "") {
  const out = new Set(["hands-off"]);
  steps.forEach((s, k) => stepClips(s, { last: k === steps.length - 1 && k > 0, where: whereFor(s) }).forEach((c) => out.add(c)));
  return [...out];
}

/** Plays clips one after another. prepare() must run inside a tap (iPhone only lets a page play sound after one). */
export class VoicePlayer {
  constructor(base = "voice/") { this.base = base; this.els = {}; this.queue = []; this.playing = false; this.log = null; }
  el(name) {
    if (!this.els[name]) {
      const a = new Audio(`${this.base}${name}.m4a`);
      a.preload = "auto"; a.setAttribute("playsinline", "");
      this.els[name] = a;
    }
    return this.els[name];
  }
  /** Inside a tap: load these clips and play each silently once, so later plays are allowed. */
  prepare(names) {
    for (const n of names) {
      const a = this.el(n);
      if (a.unlocked) continue;
      a.muted = true;
      const p = a.play();
      const done = () => { a.pause(); a.currentTime = 0; a.muted = false; a.unlocked = true; };
      if (p?.then) p.then(done, () => { a.muted = false; }); else done();
    }
  }
  /** Say these clips in order, after anything already being said. */
  say(names) {
    this.queue.push(...names.filter(Boolean));
    if (!this.playing) this.next();
  }
  stop() { this.queue = []; for (const a of Object.values(this.els)) { a.pause(); } this.playing = false; }
  next() {
    const name = this.queue.shift();
    if (!name) { this.playing = false; return; }
    this.playing = true;
    const a = this.el(name);
    a.muted = false;
    try { a.currentTime = 0; } catch { /* not loaded yet */ }
    const go = () => { a.onended = a.onerror = null; this.next(); };
    a.onended = go; a.onerror = () => { this.log?.(`${name}: could not load`); go(); };
    const p = a.play();
    if (p?.catch) p.catch((e) => { this.log?.(`${name}: ${e.name}`); go(); });
  }
}
