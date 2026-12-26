// The guide's tones as short WAV clips played through <audio> elements.
// On iPhone, Web Audio is muted by the silent switch and can be interrupted by spoken cues;
// media elements play like a music app does, so the tones are heard either way.

/** The tones: [frequency Hz, length ms, gap before it ms]. */
export const TONES = {
  tick: [[660, 90]],                   // 3-2-1 before the next pour
  go: [[880, 280]],                    // pour now
  stop: [[990, 90], [990, 90, 60]],    // a few grams left: get ready to stop
  fast: [[1250, 140]],                 // too fast: high
  slow: [[320, 220]],                  // too slow: low
  valve: [[760, 160], [500, 260, 50]], // open or close the valve: two falling notes
};

/** A mono 16-bit PCM WAV file (as bytes) with the given tone segments, with short fades so they don't click. */
export function makeWav(segments, rate = 22050, volume = 0.6) {
  const samples = [];
  for (const [freq, ms, gap = 0] of segments) {
    for (let i = 0; i < Math.round(rate * gap / 1000); i++) samples.push(0);
    const n = Math.round(rate * ms / 1000), fade = Math.min(n / 4, rate * 0.008);
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / fade, (n - 1 - i) / fade);
      samples.push(Math.sin(2 * Math.PI * freq * i / rate) * env * volume);
    }
  }
  for (let i = 0; i < Math.round(rate * 0.03); i++) samples.push(0); // a little tail: some players clip the end
  const data = samples.length * 2, buf = new ArrayBuffer(44 + data), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + data, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, data, true);
  samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Uint8Array(buf);
}

/** Plays the tones. unlock() must be called inside a tap (iOS only lets a page play sound after one). */
export class Beeper {
  constructor() { this.els = null; this.unlocked = false; }
  build() {
    if (this.els) return;
    // ask iOS to treat the page's sound like media playback (plays with the silent switch on), where supported
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* older iOS */ }
    this.els = {};
    for (const [name, segs] of Object.entries(TONES)) {
      const el = new Audio(URL.createObjectURL(new Blob([makeWav(segs)], { type: "audio/wav" })));
      el.preload = "auto"; el.setAttribute("playsinline", "");
      this.els[name] = el;
    }
  }
  /** Inside a tap: play every clip silently once, so later plays (outside a tap) are allowed. */
  unlock() {
    this.build();
    for (const el of Object.values(this.els)) {
      el.muted = true;
      const p = el.play();
      const done = () => { el.pause(); el.currentTime = 0; el.muted = false; };
      if (p?.then) p.then(done, () => { el.muted = false; }); else done();
    }
    this.unlocked = true;
  }
  play(name) {
    const el = this.els?.[name];
    if (!el) return Promise.resolve(false);
    try { el.currentTime = 0; } catch { /* not loaded yet */ }
    el.muted = false;
    return (el.play() || Promise.resolve()).then(() => true, () => false);
  }
}
