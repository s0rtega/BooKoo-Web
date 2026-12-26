// BOOKOO Themis Ultra / Mini BLE protocol, from BooKoo's own MIT-licensed spec:
// https://github.com/BooKooCode/OpenSource/blob/main/bookoo_ultra_scale/protocols.md
// Pure functions only (no browser APIs), so they run in Node tests too.

// Full 128-bit UUIDs: some iOS Web Bluetooth apps (Bluefy) reject the short numeric form.
export const uuid16 = (n) => `0000${n.toString(16).padStart(4, "0")}-0000-1000-8000-00805f9b34fb`;
export const SERVICE = uuid16(0x0ffe);
export const CHAR_COMMAND = uuid16(0xff12); // write
export const CHAR_DATA = uuid16(0xff11);    // notify

export const PRODUCT = 0x03;
export const TYPE_COMMAND = 0x0a;
export const TYPE_WEIGHT = 0x0b;
export const TYPE_AUTO_EVENT = 0x0d;
export const TYPE_POWDER = 0x0f;
export const PACKET_LEN = 20;

export const CMD = {
  tare: 0x01,
  beep: 0x02,          // d2 = 0..3
  autoOff: 0x03,       // d2 = 5..30 minutes
  timerStart: 0x04,
  timerStop: 0x05,
  timerReset: 0x06,
  tareAndStart: 0x07,
  flowSmoothing: 0x08, // d1 = 0 off / 1 on
  calibrate: 0x09,
  autoStop: 0x0b,
  powderWeight: 0x0d,  // d1,d2 = grams*10, big-endian
  shutdown: 0x15,
  autoReady: 0x18,     // d1 = 0 enter ready / 1 exit ready
  keepAwake: 0x25,     // firmware >= 4.0.1
};

export const AUTO_EVENT = { 0: "stopped", 1: "started", 2: "ready", 3: "exit-ready", 4: "exit-done" };

export function xor(bytes, end = bytes.length) {
  let c = 0;
  for (let i = 0; i < end; i++) c ^= bytes[i];
  return c & 0xff;
}

/** 6-byte command: 03 0A cmd d1 d2 checksum */
export function command(cmd, d1 = 0, d2 = 0) {
  const b = new Uint8Array([PRODUCT, TYPE_COMMAND, cmd & 0xff, d1 & 0xff, d2 & 0xff, 0]);
  b[5] = xor(b, 5);
  return b;
}

export function powderWeightCommand(grams) {
  const v = Math.round(Math.min(999.9, Math.max(0.1, grams)) * 10);
  return command(CMD.powderWeight, v >> 8, v & 0xff);
}

const u24 = (b, i) => (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
const u16 = (b, i) => (b[i] << 8) | b[i + 1];
// The spec calls the sign byte "symbol data points (+/-)"; community clients read it as ASCII '-' (0x2D).
const sign = (byte) => (byte === 0x2d ? -1 : 1);

/**
 * Parse one 20-byte notification. Returns null for packets that are not ours or fail the checksum.
 *   {type:'weight', ms, unit, grams, flow, battery, standbyMin, beep, smoothing}
 *   {type:'powder', grams}
 *   {type:'auto', event, ms, grams, result}
 */
export function parsePacket(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < PACKET_LEN || b[0] !== PRODUCT) return null;
  if (xor(b, PACKET_LEN - 1) !== b[PACKET_LEN - 1]) return { type: "bad-checksum" };
  switch (b[1]) {
    case TYPE_WEIGHT:
      return {
        type: "weight",
        ms: u24(b, 2),
        unit: b[5] === 2 ? "oz" : "g",
        grams: (sign(b[6]) * u24(b, 7)) / 100,
        flow: (sign(b[10]) * u16(b, 11)) / 100,
        battery: b[13],
        standbyMin: u16(b, 14) / 10,
        beep: b[16],
        smoothing: b[17] === 1,
      };
    case TYPE_POWDER:
      return { type: "powder", grams: (sign(b[2]) * u24(b, 3)) / 100 };
    case TYPE_AUTO_EVENT:
      return {
        type: "auto",
        event: AUTO_EVENT[b[2]] ?? `unknown-${b[2]}`,
        ms: u24(b, 3),
        grams: (sign(b[6]) * u24(b, 7)) / 100,
        result: (sign(b[10]) * u16(b, 11)) / 100, // avg flow (timing mode) or ratio (ratio mode)
      };
    default:
      return { type: "unknown", code: b[1] };
  }
}

/** A notification can, in principle, carry several packets back to back. */
export function parseNotification(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const out = [];
  for (let i = 0; i + PACKET_LEN <= b.length; i += PACKET_LEN) {
    const p = parsePacket(b.subarray(i, i + PACKET_LEN));
    if (p) out.push(p);
  }
  return out;
}

/** Build a weight packet (for the simulator and tests). */
/** Build a powder-weight (dose) packet, as the scale sends when its dose is set (for the simulator and tests). */
export function powderPacket(grams) {
  const b = new Uint8Array(PACKET_LEN), w = Math.round(Math.abs(grams) * 100);
  b.set([PRODUCT, TYPE_POWDER, grams < 0 ? 0x2d : 0x2b, w >> 16, (w >> 8) & 0xff, w & 0xff]);
  b[19] = xor(b, 19);
  return b;
}

export function weightPacket({ ms = 0, grams = 0, flow = 0, battery = 80, standbyMin = 15, beep = 1, smoothing = false }) {
  const b = new Uint8Array(PACKET_LEN);
  const w = Math.round(Math.abs(grams) * 100);
  const f = Math.round(Math.abs(flow) * 100);
  const m = Math.max(0, Math.round(ms)) & 0xffffff;
  const s = Math.round(standbyMin * 10);
  b.set([PRODUCT, TYPE_WEIGHT, m >> 16, (m >> 8) & 0xff, m & 0xff, 1, grams < 0 ? 0x2d : 0x2b,
    w >> 16, (w >> 8) & 0xff, w & 0xff, flow < 0 ? 0x2d : 0x2b, f >> 8, f & 0xff,
    battery, s >> 8, s & 0xff, beep, smoothing ? 1 : 0, 0]);
  b[19] = xor(b, 19);
  return b;
}

// ------------------------------------------------------------------ recipe plan
/** "0:45=45,1:15=120" -> [{t:45,g:45},{t:75,g:120}] */
export function parsePlan(text) {
  return String(text || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const [tm, g] = part.split("=");
      return { t: parseTime(tm), g: Number(g) };
    })
    // bounded: a plan from a link or the coach can't make the charts loop for ever (0–60 min, 0–5 kg, 30 points)
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.g) && p.t >= 0 && p.t <= MAX_PLAN_S && p.g >= 0 && p.g <= MAX_PLAN_G)
    .sort((a, b) => a.t - b.t)
    .slice(0, MAX_PLAN_POINTS);
}
export const MAX_PLAN_S = 3600, MAX_PLAN_G = 5000, MAX_PLAN_POINTS = 30;

export function parseTime(s) {
  s = String(s).trim();
  if (!s.includes(":")) return Number(s);
  return s.split(":").reduce((acc, p) => acc * 60 + Number(p), 0);
}

export function fmtTime(sec) {
  // round to tenths first, so 59.96 s reads 1:00.0 rather than 0:60.0
  const tenths = Math.round(Math.max(0, sec) * 10);
  const m = Math.floor(tenths / 600);
  const s = (tenths - m * 600) / 10;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/**
 * Where you should be now, and what pour rate gets you to the next checkpoint.
 * Each checkpoint means "be at g grams by time t"; the stretch before it is a straight line.
 */
export function pacing(plan, t, grams) {
  if (!plan.length) return null;
  let prev = { t: 0, g: 0 };
  for (const cp of plan) {
    if (t <= cp.t) {
      const frac = cp.t === prev.t ? 1 : (t - prev.t) / (cp.t - prev.t);
      const target = prev.g + (cp.g - prev.g) * frac;
      const remaining = cp.t - t;
      return {
        target,
        diff: grams - target,
        next: cp,
        secondsLeft: remaining,
        neededRate: remaining > 0.5 ? Math.max(0, (cp.g - grams) / remaining) : null,
      };
    }
    prev = cp;
  }
  const last = plan[plan.length - 1];
  return { target: last.g, diff: grams - last.g, next: null, secondsLeft: 0, neededRate: null };
}

// ------------------------------------------------------------------ export
/**
 * The brew file the coach reads (tools/brew_curve.py): a JSON object with metadata
 * and a "points" list of {time, weight, flowRate}.
 */
export function toExportJson(session) {
  return {
    app: "pourover-coach-webapp",
    format: 1,
    name: session.name || "",
    date: session.startedAt,
    dose: session.dose ?? null,
    plan: session.planText || "",
    scale: session.scale || "",
    autoEvents: session.events || [],
    // added in format 1 without breaking older readers: all optional
    appVersion: session.appVersion ?? null,
    // wall-clock time of the first water (= 0:00 of the points), to line an external phone video up with the curve
    firstWaterAt: session.firstWaterAt ? { iso: session.firstWaterAt, recordingS: 0 } : null,
    baselineG: session.baselineG ?? 0, // grams on the scale at the first water, already subtracted from the weights
    tareEvents: session.tareEvents || [],
    recipeId: session.recipeId ?? null,
    steps: session.steps ?? null,
    ...(session.videoLog?.length ? { videoLog: session.videoLog } : {}),
    ...(session.speechLog?.length ? { speechLog: session.speechLog } : {}), // what happened to each spoken cue
    ...(session.gaps?.length ? { gaps: session.gaps } : {}), // seconds without weight: the scale was disconnected
    ...(session.scaleLog?.length ? { scaleLog: session.scaleLog } : {}), // did the scale obey the app's commands
    points: session.points.map((p) => ({
      time: Math.round(p.t * 100) / 100,
      weight: Math.round(p.g * 100) / 100,
      flowRate: Math.round(p.flow * 100) / 100,
      scaleMs: p.ms ?? null,
    })),
  };
}

export function toCsv(session) {
  const rows = [["time_s", "weight_g", "flow_gs", "scale_ms"]];
  for (const p of session.points) rows.push([p.t.toFixed(2), p.g.toFixed(2), p.flow.toFixed(2), p.ms ?? ""]);
  return rows.map((r) => r.join(",")).join("\n") + "\n";
}

export function exportFileName(session, ext) {
  const d = new Date(session.startedAt);
  const pad = (n) => String(n).padStart(2, "0");
  return `brew-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
}

// ------------------------------------------------------------------ did the scale obey?
/**
 * After "reset timer" + "start timer", the weight packets' milliseconds show whether the scale obeyed.
 * beforeMs: the scale's ms just before the commands; samples: [{at (app ms), ms (scale ms)}] from the 3 s after.
 *   { known, reset, running, hint }   hint: what to change on the scale, or "" when it obeyed.
 * The timer commands only work in the scale's manual timing or ratio mode: in weight mode the timer never
 * moves, and in auto mode the scale runs (and keeps) its own timer.
 */
export function timerResponse(beforeMs, samples) {
  const s = (samples || []).filter((x) => Number.isFinite(x?.ms));
  if (s.length < 3) return { known: false, reset: false, running: false, hint: "" };
  const span = s.at(-1).at - s[0].at;
  const running = s.at(-1).ms - s[0].ms >= Math.min(500, span / 2);
  const reset = s.some((x) => x.ms <= 1500 || (beforeMs > 2000 && x.ms < beforeMs - 1000));
  const hint = reset && running ? ""
    : !running ? "The scale's timer didn't start: it's in weight mode. Switch the scale to its timer (or ratio) mode, manual, for the app to run its clock."
    : "The scale ignored the app's timer reset and kept its own timer: it's probably in auto mode. Switch it to manual timer (or ratio) mode so its clock starts with the app's.";
  return { known: true, reset, running, hint };
}
