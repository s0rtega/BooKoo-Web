// Is a change in weight water, or a hand? Stirring, a swirl, a push on the Switch lever and a kettle resting on the
// dripper all move the reading, and none of them adds water. Pure functions, no browser APIs.
// Mirrored by calm_movement in tools/brew_curve.py (PouroverCoach repo).

const RATE = 25;      // g/s: no kettle pours faster (MAX_WATER_RATE in analysis.js)
const LIKELY = 15;    // g/s: the most that could have gone in while the weight couldn't be trusted
const JUMP = 3;       // grams a real reading can hop between two packets
const CALM_S = 0.8;   // the reading has to look like water (steady, or a smooth rise) for this long
const CALM_G = 1.2;   // and stay this close to a straight line
const GIVE_UP_S = 5;  // a new level that stays this long is real: something was put on the scale
const LIFTED = 30;    // a fall this big is the dripper off the scale, not a new level
const LIFTED_S = 15;

/** Feed it every reading; `g` is the weight that can be trusted and `moving` is true while the reading can't be;
 *  `calmedFrom` is set on the one reading that ends a stretch of movement: when it began. */
export class SteadyWeight {
  constructor() { Object.assign(this, { g: null, t: 0, moving: false, since: 0, from: null, recent: [] }); }
  /** strict: the recipe says stir or swirl now, so even small wobbles count as movement. */
  update(t, raw, strict = false) {
    this.calmedFrom = null;
    const R = this.recent;
    if (this.g == null || t - (R.at(-1)?.t ?? t) > 2) { // the first reading, or the first after a gap in the signal
      Object.assign(this, { from: null, bridge: false, g: raw, t, moving: false, flat: null, recent: [{ t, g: raw }] }); return this;
    }
    const last = R.at(-1);
    R.push({ t, g: raw });
    while (R.length > 4 && R[1].t <= t - CALM_S) R.shift(); // at least 4 readings, for recordings with few a second
    if (!this.moving) {
      const jump = strict ? JUMP / 2 : JUMP;
      if (raw - last.g <= jump + RATE * (t - last.t) && raw >= this.g - jump) { this.g = raw; this.t = t; return this; }
      Object.assign(this, { moving: true, since: t, recent: [{ t, g: raw }] });
      return this;
    }
    if (this.calm()) {
      const near = (level) => raw >= level - JUMP && raw <= level + JUMP + LIKELY * (t - this.t), low = this.g - raw;
      const back = near(this.g) || (low > 0 && low < LIFTED) || (this.from != null && low > 0 && raw >= this.from - JUMP);
      const stays = t - R[0].t >= CALM_S && this.flatFor(t, raw) >= (low >= LIFTED ? LIFTED_S : GIVE_UP_S);
      if (back || stays) {
        this.from = -low > JUMP ? this.g : null; // where it was, in case what looked like water was a hand or a thing put down
        this.bridge = back;
        Object.assign(this, { g: raw, t, moving: false, flat: null, calmedFrom: this.since });
      }
    } else this.flat = null;
    return this;
  }
  flatFor(t, raw) { if (!this.flat || Math.abs(raw - this.flat.g) > 4) this.flat = { t, g: raw }; return t - this.flat.t; }
  /** The last CALM_S fit a straight line that water could draw. */
  calm() {
    const R = this.recent, n = R.length;
    if (n < 4 || R.at(-1).t - R[0].t < CALM_S - 0.15) return false;
    const mt = R.reduce((a, p) => a + p.t, 0) / n, mg = R.reduce((a, p) => a + p.g, 0) / n;
    const k = R.reduce((a, p) => a + (p.t - mt) * (p.g - mg), 0) / R.reduce((a, p) => a + (p.t - mt) ** 2, 0);
    return k > -1 && k < RATE && R.every((p) => Math.abs(p.g - mg - k * (p.t - mt)) <= CALM_G);
  }
}

/**
 * The same rule for a finished recording: a stretch of movement is replaced, in place, by a straight line between the
 * good readings on either side. One that never came back (the dripper lifted off, something left on the scale) stays.
 * Returns the stretches of half a second or more: [{ from, to }] in seconds.
 */
export function calmMovement(pts) {
  const s = new SteadyWeight(), out = [];
  let a = null;
  pts.map((p) => ({ ...p })).forEach((p, i) => {
    const was = s.moving; s.update(p.t, p.g);
    if (!was && s.moving) a = i - 1;
    if (was && !s.moving) {
      if (s.bridge && a >= 0) {
        // calm began CALM_S ago: join up there, so the water poured since then keeps its true times
        let b = i; while (b > a + 1 && pts[b - 1].t >= p.t - CALM_S + 0.15) b--;
        for (let j = a + 1; j < b; j++) { pts[j].g = pts[a].g + (pts[j].t - pts[a].t) / (pts[b].t - pts[a].t) * (pts[b].g - pts[a].g); pts[j].moved = true; }
        if (pts[b].t - pts[a].t >= 0.5) out.push({ from: Math.round(pts[a].t * 10) / 10, to: Math.round(pts[b].t * 10) / 10 });
      }
      a = null;
    }
  });
  return out;
}
