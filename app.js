import {
  SERVICE, CHAR_COMMAND, CHAR_DATA, CMD, command, parseNotification, weightPacket,
  parsePlan, parseTime, pacing, fmtTime, toExportJson, toCsv, exportFileName,
} from "./protocol.js";
import { analyseBrew, brewSummary, BAND } from "./analysis.js";
import { coachBrew, historyEntry } from "./coach.js";

const $ = (id) => document.getElementById(id);
const HISTORY_KEY = "pourover-coach-history";
const SETTINGS_KEY = "pourover-coach-settings";
const KEY_KEY = "pourover-coach-api-key";
const PROFILE_KEY = "pourover-coach-profile";
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const POUR_FLOW = 0.8;           // g/s that counts as pouring
const AUTOSTART_GRAMS = 1.0;     // weight that triggers an armed brew
const MAX_BREW_S = 15 * 60;

// ------------------------------------------------------------------ state
const state = {
  link: null,            // {write(bytes), disconnect(), name}
  live: { grams: null, flow: null, flowS: null, battery: null, smoothing: false },
  targetRate: null,      // g/s to aim for while pouring (null: no target)
  armed: false,          // waiting for water to start recording
  rec: null,             // current session {startedAt, t0, points, events, ...}
  last: null,            // last finished session
  plan: [],
  cues: [],              // [{at:"0:45", say:"…"}] from the last coaching you applied
  lastId: null,          // history id of the last finished brew
  rating: null,
  dirty: true,
};

// ------------------------------------------------------------------ BLE link
async function connectBle() {
  const all = new URLSearchParams(location.search).has("all");
  const device = await navigator.bluetooth.requestDevice(all
    ? { acceptAllDevices: true, optionalServices: [SERVICE] }
    : { filters: [{ services: [SERVICE] }, { namePrefix: "BOOKOO" }, { namePrefix: "BooKoo" }, { namePrefix: "Bookoo" }],
        optionalServices: [SERVICE] });
  setStatus(`Connecting to ${device.name || "scale"}…`);
  const server = await device.gatt.connect();
  const svc = await server.getPrimaryService(SERVICE);
  const cmdChar = await svc.getCharacteristic(CHAR_COMMAND);
  const dataChar = await svc.getCharacteristic(CHAR_DATA);
  dataChar.addEventListener("characteristicvaluechanged", (e) => {
    const v = e.target.value;
    onBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  });
  await dataChar.startNotifications();
  device.addEventListener("gattserverdisconnected", () => onDisconnected("Scale disconnected"));
  let queue = Promise.resolve();
  return {
    name: device.name || "BOOKOO scale",
    // GATT allows one operation at a time: serialise writes
    write: (bytes) => (queue = queue.then(() =>
      (cmdChar.writeValueWithoutResponse ? cmdChar.writeValueWithoutResponse(bytes) : cmdChar.writeValue(bytes))
    ).catch((err) => console.warn("write failed", err))),
    disconnect: () => device.gatt.connected && device.gatt.disconnect(),
  };
}

// ------------------------------------------------------------------ simulated scale
// Pours the profile recipe so the app can be tried (and tested) without hardware.
// ?speed=4 runs it four times faster.
class SimScale {
  constructor(onBytes, speed = 1) {
    this.onBytes = onBytes;
    this.speed = speed;
    this.name = "Demo scale";
    this.raw = 0; this.offset = 0; this.pourStart = null;
    this.timerMs = 0; this.timerRunning = false; this.smoothing = false;
    this.lastRaw = 0; this.flow = 0;
    this.prevNow = performance.now();
    this.iv = setInterval(() => this.tick(), 100 / speed);
  }
  // [start s, end s, cumulative g] relative to when the demo "barista" starts pouring
  static POURS = [[0, 10, 45], [45, 65, 120], [75, 95, 180], [105, 125, 230], [135, 170, 300]];
  rawAt(t) {
    let g = 0;
    for (const [a, b, target] of SimScale.POURS) {
      if (t < a) break;
      g = t >= b ? target : g + (target - g) * (t - a) / (b - a);
    }
    return g;
  }
  tick() {
    const now = performance.now();
    const dt = ((now - this.prevNow) / 1000) * this.speed;
    this.prevNow = now;
    if (this.timerRunning) this.timerMs += dt * 1000;
    if (this.pourStart !== null) {
      const t = ((now - this.pourStart) / 1000) * this.speed;
      // a human hand isn't a pump: wobble the pour rate a little (still never pours backwards)
      this.raw = this.rawAt(t + 0.35 * Math.sin(t * 2.1)) + (Math.random() - 0.5) * 0.05;
    }
    const inst = dt > 0 ? (this.raw - this.lastRaw) / dt : 0;
    this.flow = this.flow * 0.6 + inst * 0.4;
    this.lastRaw = this.raw;
    this.onBytes(weightPacket({ ms: this.timerMs, grams: this.raw - this.offset, flow: Math.max(-9, this.flow),
      battery: 87, smoothing: this.smoothing }));
  }
  write(bytes) {
    const [, , cmd, d1] = bytes;
    if (cmd === CMD.tare || cmd === CMD.tareAndStart) this.offset = this.raw;
    if (cmd === CMD.timerStart || cmd === CMD.tareAndStart) this.timerRunning = true;
    if (cmd === CMD.timerStop) this.timerRunning = false;
    if (cmd === CMD.timerReset || cmd === CMD.tareAndStart) this.timerMs = 0;
    if (cmd === CMD.flowSmoothing) this.smoothing = d1 === 1;
    // after a tare the demo barista starts pouring 2 s later
    if ((cmd === CMD.tare || cmd === CMD.tareAndStart) && this.pourStart === null) {
      setTimeout(() => { this.pourStart = performance.now(); }, 2000 / this.speed);
    }
    return Promise.resolve();
  }
  disconnect() { clearInterval(this.iv); onDisconnected("Demo stopped"); }
}

// ------------------------------------------------------------------ incoming data
function onBytes(bytes) {
  for (const p of parseNotification(bytes)) {
    if (p.type === "weight") onWeight(p);
    else if (p.type === "auto") onAutoEvent(p);
    else if (p.type === "bad-checksum") console.debug("dropped packet with bad checksum");
  }
}

function onWeight(p) {
  const L = state.live;
  L.grams = p.unit === "oz" ? p.grams * 28.3495 : p.grams;
  L.flow = p.unit === "oz" ? p.flow * 28.3495 : p.flow;
  // the scale's flow jumps around: a short running average (~1 s at 10 packets/s) is easier to pour to
  L.flowS = L.flowS === null ? L.flow : L.flowS + 0.25 * (L.flow - L.flowS);
  L.battery = p.battery;
  if (L.smoothing !== p.smoothing) { L.smoothing = p.smoothing; $("smoothing").checked = p.smoothing; }
  if (state.armed) {
    // the tare takes a moment: only arm once the scale has read ~0
    if (Math.abs(L.grams) < 0.5) state.zeroSeen = true;
    else if (state.zeroSeen && L.grams >= AUTOSTART_GRAMS) beginRecording(true);
  }
  if (state.rec) {
    const t = (performance.now() - state.rec.t0) / 1000 * state.rec.speed;
    state.rec.points.push({ t, g: L.grams, flow: L.flow, ms: p.ms });
    if (t > MAX_BREW_S) stopBrew();
    speakDueCues(t);
  }
  state.dirty = true;
}

function onAutoEvent(p) {
  const rec = state.rec;
  if (rec) rec.events.push({ event: p.event, t: (performance.now() - rec.t0) / 1000 * rec.speed, grams: p.grams, result: p.result });
  if (p.event === "started" && state.armed) beginRecording(false);
  if (p.event === "stopped" && rec) stopBrew();
}

// ------------------------------------------------------------------ brew flow
function send(cmd, d1, d2) { state.link?.write(command(cmd, d1, d2)); }

function startBrew() {
  saveSettings();
  primeSpeech();
  state.last = null;
  $("result").classList.add("hidden");
  if ($("autostart").checked) {
    send(CMD.tare);
    send(CMD.timerReset);
    state.armed = true;
    state.zeroSeen = false;
    setStatus("Tared. Waiting for water…");
  } else {
    send(CMD.tareAndStart);
    beginRecording(false);
  }
  toggleBrewButtons(true);
  keepScreenOn(true);
}

function beginRecording(fromWater) {
  state.armed = false;
  if (fromWater) send(CMD.timerStart);
  state.rec = {
    startedAt: new Date().toISOString(), t0: performance.now(), speed: state.link?.speed || 1,
    points: [], events: [], name: $("name").value.trim(), dose: Number($("dose").value) || null,
    planText: $("plan").value.trim(), scale: state.link?.name || "", targetRate: state.targetRate,
  };
  setStatus(`Recording on ${state.link?.name || "scale"}`);
}

function stopBrew() {
  const rec = state.rec;
  state.armed = false;
  state.rec = null;
  send(CMD.timerStop);
  toggleBrewButtons(false);
  keepScreenOn(false);
  setStatus(state.link ? `Connected to ${state.link.name}` : "Not connected");
  if (!rec || rec.points.length < 5) return;
  state.last = rec;
  state.lastId = addHistory(rec).id;
  showResult(rec);
  resetTaste();
}

function toggleBrewButtons(brewing) {
  $("start").classList.toggle("hidden", brewing);
  $("stop").classList.toggle("hidden", !brewing);
}

// ------------------------------------------------------------------ summary
export function summarise(rec, plan = parsePlan(rec.planText)) {
  const pts = rec.points;
  const total = Math.max(...pts.map((p) => p.g));
  const end = pts[pts.length - 1].t;
  const pours = [];
  let cur = null;
  for (const p of pts) {
    if (p.flow > POUR_FLOW) {
      if (cur && p.t - cur.end <= 1.5) cur.end = p.t;
      else { cur = { start: p.t, end: p.t, g0: p.g }; pours.push(cur); }
      cur.g1 = p.g;
    }
  }
  const real = pours.filter((q) => q.end - q.start >= 1.5);
  const bloom = real[0];
  const pourSecs = real.reduce((s, q) => s + (q.end - q.start), 0);
  const at = (t) => {
    const i = pts.findIndex((p) => p.t >= t);
    return i < 0 ? null : pts[i].g;
  };
  return {
    total, end, pours: real.length,
    pouringEnds: real.length ? real[real.length - 1].end : null,
    bloomG: bloom ? bloom.g1 : null,
    bloomRatio: bloom && rec.dose ? bloom.g1 / rec.dose : null,
    avgFlow: pourSecs ? real.reduce((s, q) => s + (q.g1 - q.g0), 0) / pourSecs : null,
    ratio: rec.dose ? total / rec.dose : null,
    plan: plan.map((cp) => ({ ...cp, actual: at(cp.t) })),
  };
}

function showResult(rec) {
  const s = summarise(rec);
  const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  let html = "<table>";
  html += row("Water", `${s.total.toFixed(1)} g${s.ratio ? ` (1:${s.ratio.toFixed(1)})` : ""}`);
  html += row("Recorded", fmtTime(s.end));
  if (s.pouringEnds !== null) html += row("Last pour ended", fmtTime(s.pouringEnds));
  html += row("Pours found", s.pours);
  if (s.bloomG !== null) html += row("Bloom", `${s.bloomG.toFixed(0)} g${s.bloomRatio ? ` (${s.bloomRatio.toFixed(1)}× dose)` : ""}`);
  if (s.avgFlow) html += row("Average pour rate", `${s.avgFlow.toFixed(1)} g/s`);
  for (const cp of s.plan) {
    if (cp.actual === null) continue;
    const d = cp.actual - cp.g;
    html += row(`At ${fmtTime(cp.t).slice(0, -2)}`, `${cp.actual.toFixed(0)} g of ${cp.g} <span class="${cls(d)}">(${d >= 0 ? "+" : ""}${d.toFixed(0)})</span>`);
  }
  html += "</table>";
  const a = analyseBrew(rec.points, { dose: rec.dose, planText: rec.planText, targetRate: rec.targetRate });
  if (a?.pours.length) {
    const tgt = rec.targetRate;
    html += `<table style="margin-top:10px"><thead><tr><th>Pour</th><th>When</th><th>Added</th><th>Avg rate</th><th>Wobble</th>${tgt ? "<th>On target</th>" : ""}</tr></thead><tbody>${
      a.pours.map((q) => `<tr><td>${q.n === 1 ? "Bloom" : q.n}</td><td>${fmtTime(q.start).slice(0, -2)}–${fmtTime(q.end).slice(0, -2)}</td>
        <td>+${q.added.toFixed(0)} g</td><td class="${tgt ? rateClass(q.rate, tgt) : ""}">${q.rate.toFixed(1)} g/s</td>
        <td>±${q.sd.toFixed(1)}</td>${tgt ? `<td>${Math.round(q.inBand * 100)} %</td>` : ""}</tr>`).join("")}</tbody></table>
      <p class="note">Wobble is how much the pour rate varied within each pour: lower is steadier.${tgt ? ` On target is the share of each pour within ±20 % of ${tgt} g/s.` : ""}</p>`;
  }
  $("summary").innerHTML = html;
  $("result").classList.remove("hidden");
}

const cls = (diff) => (Math.abs(diff) <= 5 ? "ok" : Math.abs(diff) <= 15 ? "warn" : "bad");

// ------------------------------------------------------------------ history & files
function loadHistory() {
  try { return JSON.parse(store.get(HISTORY_KEY)) || []; } catch { return []; }
}

function saveHistory(h) {
  // keep as many brews as fit; drop the oldest if the browser's storage is full
  for (let n = Math.min(h.length, 30); n > 0; n--) {
    if (store.set(HISTORY_KEY, JSON.stringify(h.slice(0, n)))) return;
  }
}

function addHistory(rec) {
  const h = loadHistory();
  const entry = toExportJson(rec);
  entry.id = rec.startedAt;
  entry.targetRate = rec.targetRate ?? null;
  entry.summary = brewSummary(analyseBrew(rec.points, { dose: rec.dose, planText: rec.planText, targetRate: rec.targetRate }));
  h.unshift(entry);
  saveHistory(h);
  renderHistory();
  return entry;
}

function updateHistory(id, patch) {
  const h = loadHistory();
  const b = h.find((x) => (x.id || x.date) === id);
  if (!b) return null;
  Object.assign(b, patch);
  saveHistory(h);
  renderHistory();
  return b;
}

function renderHistory() {
  const h = loadHistory();
  $("history").innerHTML = h.length ? h.map((b, i) => {
    const total = Math.max(0, ...b.points.map((p) => p.weight));
    const d = new Date(b.date);
    const rating = b.taste?.rating ? `${b.taste.rating}/10` : "–";
    return `<tr><td>${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${escapeHtml(b.taste?.coffee || b.name || "–")}</td><td>${total.toFixed(0)} g</td><td>${rating}</td>
      <td>${b.coaching ? `<button data-view="${i}">Coaching</button> ` : ""}<button data-dl="${i}">.json</button> <button data-del="${i}" title="Delete">✕</button></td></tr>`;
  }).join("") : `<tr><td colspan="5" class="note">No brews yet.</td></tr>`;
}

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ------------------------------------------------------------------ UI: readouts, pace, chart
function render() {
  if (state.dirty) {
    state.dirty = false;
    const L = state.live;
    $("weight").textContent = L.grams === null ? "–" : L.grams.toFixed(1);
    const f = L.flowS === null ? null : Math.max(0, L.flowS);
    $("flow").textContent = f === null ? "–" : f.toFixed(1);
    $("flow").className = state.rec && state.targetRate && f > POUR_FLOW ? rateClass(f, state.targetRate) : "";
    const rec = state.rec || state.last;
    const t = state.rec ? (performance.now() - state.rec.t0) / 1000 * state.rec.speed
      : rec ? rec.points[rec.points.length - 1].t : 0;
    $("time").textContent = fmtTime(t);
    renderPace(t);
    drawChart(rec, t);
  }
  requestAnimationFrame(render);
}

function renderPace(t) {
  const el = $("pace");
  if (!state.rec || !state.plan.length || state.live.grams === null) {
    el.innerHTML = state.armed
      ? `<span class="big">Ready</span><span class="note">Recording starts when water reaches the scale.</span>`
      : `<span class="note">${state.plan.length ? "Start a brew to see your pace against the plan." : "Add a plan to see your pace."}</span>`;
    return;
  }
  const cue = state.cueShown && performance.now() - state.cueShown.at < 8000
    ? `<div class="cue-now" style="flex-basis:100%">${escapeHtml(state.cueShown.say)}</div>` : "";
  const p = pacing(state.plan, t, state.live.grams);
  if (!p.next) {
    el.innerHTML = `<span class="big">Plan done</span><span>${state.live.grams.toFixed(0)} g of ${p.target} g · let it draw down, then Stop.</span>${cue}`;
    return;
  }
  const d = p.diff;
  const f = Math.max(0, state.live.flowS ?? 0);
  const tr = state.targetRate;
  const rateMsg = tr && f > POUR_FLOW
    ? `<span class="rate-msg ${rateClass(f, tr)}" style="flex-basis:100%">${f.toFixed(1)} g/s · ${
      f > tr * (1 + BAND) ? "slow down" : f < tr * (1 - BAND) ? "speed up" : "steady"}</span>` : "";
  const rate = p.neededRate === null ? "" : `<span>pour ≈ <b>${p.neededRate.toFixed(1)} g/s</b> to hit ${p.next.g} g by ${fmtTime(p.next.t).slice(0, -2)}</span>`;
  el.innerHTML = `<span class="big ${cls(d)}">${d >= 0 ? "+" : ""}${d.toFixed(0)} g</span>
    <span>target now ${p.target.toFixed(0)} g</span>${rate}${rateMsg}${cue}`;
}

function drawChart(rec, tNow) {
  const cv = $("chart");
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const c = cv.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.documentElement);
  const col = (n) => css.getPropertyValue(n).trim();
  const plan = rec ? parsePlan(rec.planText) : state.plan;
  const pts = rec ? rec.points : [];
  const L = 40, R = 40, T = 10, B = 24;
  const tMax = Math.max(60, (plan.at(-1)?.t || 0) * 1.08, tNow + 10);
  const gMax = Math.max(50, ...plan.map((p) => p.g), ...pts.map((p) => p.g)) * 1.1;
  const X = (t) => L + (t / tMax) * (W - L - R);
  const Yg = (g) => H - B - (g / gMax) * (H - T - B);
  c.font = "11px system-ui"; c.fillStyle = col("--muted"); c.strokeStyle = col("--line"); c.lineWidth = 1;
  const step = tMax > 150 ? 30 : 15;
  for (let s = 0; s <= tMax; s += step) {
    c.beginPath(); c.moveTo(X(s), T); c.lineTo(X(s), H - B); c.stroke();
    c.fillText(fmtTime(s).slice(0, -2), X(s) - 12, H - 7);
  }
  for (let g = 0; g <= gMax; g += gMax > 200 ? 50 : 25) c.fillText(`${g}`, 6, Yg(g) + 4);
  // plan
  if (plan.length) {
    c.strokeStyle = col("--plan"); c.setLineDash([5, 4]); c.beginPath(); c.moveTo(X(0), Yg(0));
    for (const p of plan) c.lineTo(X(p.t), Yg(p.g));
    c.stroke(); c.setLineDash([]);
    c.fillStyle = col("--plan");
    for (const p of plan) { c.beginPath(); c.arc(X(p.t), Yg(p.g), 3.5, 0, 7); c.fill(); }
  }
  const line = (key, Y, color, width) => {
    if (pts.length < 2) return;
    c.strokeStyle = color; c.lineWidth = width; c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(X(p.t), Y(p[key])) : c.moveTo(X(p.t), Y(p[key]))));
    c.stroke(); c.lineWidth = 1;
  };
  line("g", Yg, col("--weight"), 2.5);
  if (state.rec) { c.strokeStyle = col("--muted"); c.beginPath(); c.moveTo(X(tNow), T); c.lineTo(X(tNow), H - B); c.stroke(); }
  drawFlowChart(rec, tNow, tMax);
}

const rateClass = (f, target) => {
  const off = Math.abs(f - target) / target;
  return off <= BAND ? "ok" : off <= BAND * 2 ? "warn" : "bad";
};

// 1-second centred average of the scale's flow, so the line shows how you poured rather than sensor noise
function smoothFlow(pts) {
  const out = new Array(pts.length);
  let j0 = 0, j1 = 0, sum = 0;
  for (let i = 0; i < pts.length; i++) {
    while (j1 < pts.length && pts[j1].t <= pts[i].t + 0.5) sum += Math.max(0, pts[j1++].flow);
    while (pts[j0].t < pts[i].t - 0.5) sum -= Math.max(0, pts[j0++].flow);
    out[i] = sum / Math.max(1, j1 - j0);
  }
  return out;
}

function drawFlowChart(rec, tNow, tMax) {
  const cv = $("flowChart");
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const c = cv.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.documentElement);
  const col = (n) => css.getPropertyValue(n).trim();
  const pts = rec ? rec.points : [];
  const fs = pts.length ? smoothFlow(pts) : [];
  const target = rec ? (rec.targetRate ?? state.targetRate) : state.targetRate;
  const L = 40, R = 40, T = 8, B = 22;
  const fMax = Math.ceil(Math.max(8, (target || 0) * 1.6, ...fs) * 1.1);
  const X = (t) => L + (t / tMax) * (W - L - R);
  const Y = (f) => H - B - (Math.max(0, f) / fMax) * (H - T - B);
  c.font = "11px system-ui"; c.lineWidth = 1;
  const step = tMax > 150 ? 30 : 15;
  for (let s = 0; s <= tMax; s += step) {
    c.strokeStyle = col("--line"); c.beginPath(); c.moveTo(X(s), T); c.lineTo(X(s), H - B); c.stroke();
    c.fillStyle = col("--muted"); c.fillText(fmtTime(s).slice(0, -2), X(s) - 12, H - 6);
  }
  const fStep = fMax > 12 ? 4 : 2;
  for (let f = 0; f <= fMax; f += fStep) c.fillText(`${f}`, 10, Y(f) + 4);
  if (target) {
    c.globalAlpha = 0.16; c.fillStyle = col("--ok");
    c.fillRect(L, Y(target * (1 + BAND)), W - L - R, Y(target * (1 - BAND)) - Y(target * (1 + BAND)));
    c.globalAlpha = 1; c.strokeStyle = col("--ok"); c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(L, Y(target)); c.lineTo(W - R, Y(target)); c.stroke(); c.setLineDash([]);
    c.fillStyle = col("--ok"); c.fillText(`${target}`, W - R + 6, Y(target) + 4);
  }
  if (fs.length > 1) {
    c.strokeStyle = col("--flow"); c.lineWidth = 2; c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(X(p.t), Y(fs[i])) : c.moveTo(X(p.t), Y(fs[i]))));
    c.stroke(); c.lineWidth = 1;
  }
  if (state.rec) {
    c.strokeStyle = col("--muted"); c.beginPath(); c.moveTo(X(tNow), T); c.lineTo(X(tNow), H - B); c.stroke();
    if (fs.length) {
      const f = fs.at(-1);
      c.fillStyle = target && f > POUR_FLOW ? col(`--${rateClass(f, target)}`) : col("--flow");
      c.beginPath(); c.arc(X(pts.at(-1).t), Y(f), 4.5, 0, 7); c.fill();
    }
  }
}

// ------------------------------------------------------------------ helpers
function setStatus(text) {
  const b = state.live.battery;
  $("status").textContent = text + (state.link && b !== null ? ` · battery ${b}%` : "");
}

let wakeLock = null;
async function keepScreenOn(on) {
  try {
    if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* not critical */ }
}

let keepAwakeTimer = null;
function onConnected(link) {
  state.link = link;
  setStatus(`Connected to ${link.name}`);
  for (const id of ["start", "tare", "reset", "smoothing"]) $(id).disabled = false;
  $("connect").classList.add("hidden"); $("demo").classList.add("hidden");
  $("disconnect").classList.remove("hidden");
  // firmware >= 4.0.1 resets its auto-off countdown on this; older firmware ignores unknown commands
  keepAwakeTimer = setInterval(() => send(CMD.keepAwake), 60_000);
}

function onDisconnected(msg) {
  clearInterval(keepAwakeTimer);
  if (state.rec) stopBrew();
  state.link = null; state.armed = false;
  for (const id of ["start", "tare", "reset", "smoothing"]) $(id).disabled = true;
  $("connect").classList.remove("hidden"); $("demo").classList.remove("hidden");
  $("disconnect").classList.add("hidden");
  toggleBrewButtons(false);
  setStatus(msg);
}

function saveSettings() {
  state.plan = parsePlan($("plan").value);
  state.targetRate = Number($("targetRate").value) > 0 ? Number($("targetRate").value) : null;
  const dose = Number($("dose").value);
  const last = state.plan.at(-1);
  $("ratio").value = last ? `${last.g} g${dose ? ` · 1:${(last.g / dose).toFixed(1)}` : ""}` : "";
  store.set(SETTINGS_KEY, JSON.stringify({ plan: $("plan").value, dose: $("dose").value,
    name: $("name").value, autostart: $("autostart").checked, cues: state.cues, speakCues: $("speakCues").checked,
    targetRate: $("targetRate").value }));
  renderCueList();
  state.dirty = true;
}

function loadSettings() {
  try {
    const s = JSON.parse(store.get(SETTINGS_KEY));
    if (s) {
      if (s.plan) $("plan").value = s.plan;
      if (s.dose) $("dose").value = s.dose;
      if (s.name) $("name").value = s.name;
      $("autostart").checked = s.autostart !== false;
      if (Array.isArray(s.cues)) state.cues = s.cues;
      if (s.targetRate) $("targetRate").value = s.targetRate;
      $("speakCues").checked = s.speakCues !== false;
    }
  } catch { /* defaults */ }
  saveSettings();
}

// ------------------------------------------------------------------ spoken cues
const CUE_LEAD_S = 2; // say each cue slightly early, so you're ready when the stage starts
function primeSpeech() {
  // iOS only lets a page speak after a tap: say nothing once, inside the Start tap
  state.cueIdx = 0; state.cueShown = null;
  try { if ($("speakCues").checked && "speechSynthesis" in window) speechSynthesis.speak(new SpeechSynthesisUtterance("")); } catch { /* no speech */ }
}
function speakDueCues(t) {
  const cues = state.cues;
  while (state.cueIdx < cues.length) {
    const c = cues[state.cueIdx];
    const at = parseTime(c.at);
    if (!Number.isFinite(at) || t < at - CUE_LEAD_S) break;
    state.cueIdx++;
    if (t > at + 10) continue; // long past (e.g. recording started late): skip it
    state.cueShown = { say: c.say, at: performance.now() };
    if ($("speakCues").checked && "speechSynthesis" in window) {
      try { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(c.say)); } catch { /* no speech */ }
    }
  }
}
function renderCueList() {
  const el = $("cueList");
  if (!state.cues.length) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.innerHTML = `<b>Cues for this plan</b> <button id="clearCues" style="padding:2px 8px;font-size:12px">Clear</button><div class="cues" style="margin-top:4px">${
    state.cues.map((c) => `<b>${escapeHtml(c.at)}</b><span>${escapeHtml(c.say)}</span>`).join("")}</div>`;
  $("clearCues").onclick = () => { state.cues = []; saveSettings(); };
}

// ------------------------------------------------------------------ coach
let coachCtl = null;
function initCoach() {
  // one-time profile import: a link ending in #profile=<base64url text> fills the profile, then the link is cleaned
  const m = location.hash.match(/^#profile=([A-Za-z0-9_-]+)/);
  if (m) {
    try {
      const b = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
      const text = new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
      store.set(PROFILE_KEY, text);
      setStatus("Brewer profile saved on this phone.");
    } catch { setStatus("That profile link didn't work."); }
    history.replaceState(null, "", location.pathname + location.search);
  }
  $("profile").value = store.get(PROFILE_KEY) || "";
  $("profile").addEventListener("change", () => store.set(PROFILE_KEY, $("profile").value.trim()));
  const key = store.get(KEY_KEY);
  $("keyStatus").textContent = key ? `Key saved (ends …${key.slice(-4)})` : "No key yet";
  if (!key) $("coachSettings").open = true;
  $("saveKey").onclick = () => {
    const v = $("apiKey").value.trim();
    if (!v) { $("keyStatus").textContent = "Paste a key first."; return; }
    if (!store.set(KEY_KEY, v)) { $("keyStatus").textContent = "This browser won't store it (private mode?)."; return; }
    $("apiKey").value = "";
    $("keyStatus").textContent = `Key saved (ends …${v.slice(-4)})`;
  };
  $("forgetKey").onclick = () => { store.del(KEY_KEY); $("apiKey").value = ""; $("keyStatus").textContent = "Key removed from this phone."; };
  $("speakCues").addEventListener("change", saveSettings);
  for (let i = 1; i <= 10; i++) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = String(i); b.setAttribute("aria-pressed", "false");
    b.onclick = () => {
      state.rating = i;
      for (const x of $("rating").children) x.setAttribute("aria-pressed", String(Number(x.textContent) === i));
    };
    $("rating").append(b);
  }
  $("coachBtn").onclick = runCoach;
  $("coachStop").onclick = () => coachCtl?.abort();
  renderCueList();
}

function resetTaste() {
  state.rating = null;
  for (const x of $("rating").children) x.setAttribute("aria-pressed", "false");
  $("tasteNotes").value = ""; $("tChanged").value = "";
  $("coachOut").classList.add("hidden"); $("coachOut").innerHTML = ""; $("coachStatus").textContent = "";
  // carry over what usually stays the same, preferring the recipe the coach last suggested
  const prev = loadHistory().find((b) => b.id !== state.lastId && b.taste);
  const next = prev?.coaching?.nextRecipe;
  $("tCoffee").value = $("name").value.trim() || prev?.taste?.coffee || "";
  $("tGrind").value = next?.grind || prev?.taste?.grind || "";
  $("tTemp").value = next?.waterC || prev?.taste?.waterC || "";
}

async function runCoach() {
  const apiKey = store.get(KEY_KEY);
  const st = $("coachStatus");
  st.classList.remove("err");
  if (!apiKey) { st.textContent = "Add your Claude API key in Coach settings first."; st.classList.add("err"); $("coachSettings").open = true; $("coachSettings").scrollIntoView(); return; }
  if (!state.rating) { st.textContent = "Rate the cup first."; st.classList.add("err"); return; }
  const all = loadHistory();
  const entry = all.find((b) => (b.id || b.date) === state.lastId);
  if (!entry) { st.textContent = "This brew isn't in the history any more."; st.classList.add("err"); return; }
  const taste = { rating: state.rating, notes: $("tasteNotes").value.trim(), coffee: $("tCoffee").value.trim(),
    grind: $("tGrind").value.trim(), waterC: Number($("tTemp").value) || null, changed: $("tChanged").value.trim() };
  updateHistory(state.lastId, { taste });
  const history = all.filter((b) => b !== entry && (b.taste || b.coaching)).slice(0, 6).map(historyEntry);
  const brew = { ...taste, dose: entry.dose, scale: entry.summary };
  coachCtl = new AbortController();
  $("coachBtn").disabled = true; $("coachStop").classList.remove("hidden");
  st.textContent = "Coaching… this usually takes under a minute.";
  try {
    const c = await coachBrew({ apiKey, profile: store.get(PROFILE_KEY), history, brew, signal: coachCtl.signal });
    updateHistory(state.lastId, { coaching: c });
    st.textContent = "";
    renderCoaching(c, false);
  } catch (e) {
    st.textContent = e.message; st.classList.add("err");
  } finally {
    $("coachBtn").disabled = false; $("coachStop").classList.add("hidden");
  }
}

function showStoredCoaching(b) {
  $("result").classList.remove("hidden");
  $("summary").innerHTML = `<p class="note">Brew from ${escapeHtml(new Date(b.date).toLocaleString())}${b.taste?.rating ? ` · rated ${b.taste.rating}/10` : ""}${b.taste?.notes ? ` · “${escapeHtml(b.taste.notes)}”` : ""}</p>`;
  renderCoaching(b.coaching, true);
  $("result").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderCoaching(c, past) {
  const out = $("coachOut");
  const e = escapeHtml;
  const nr = c.nextRecipe || {};
  const bits = [nr.doseG && `${nr.doseG} g coffee`, nr.grind && `grind ${nr.grind}`, nr.waterC && `${nr.waterC} °C`,
    nr.pourRateGs > 0 && `pour at ${nr.pourRateGs} g/s`].filter(Boolean).join(" · ");
  out.innerHTML = `<div class="coach">
    <div class="headline">${e(c.headline || "")}</div>
    ${c.wentWell?.length ? `<div><h3>What went well</h3><ul>${c.wentWell.map((x) => `<li>${e(x)}</li>`).join("")}</ul></div>` : ""}
    ${c.holdingBack?.length ? `<div><h3>What's holding you back</h3><ul>${c.holdingBack.map((x) => `<li><b>${e(x.issue)}:</b> ${e(x.detail)}</li>`).join("")}</ul></div>` : ""}
    <div class="change"><span class="note">YOUR ONE CHANGE FOR NEXT BREW</span>
      <span class="what">${e(c.oneChange?.change || "")}</span>
      ${c.oneChange?.why ? `<span>${e(c.oneChange.why)}</span>` : ""}
      ${c.oneChange?.notice ? `<span class="note">Notice: ${e(c.oneChange.notice)}</span>` : ""}
      ${c.secondary ? `<span class="note">Secondary: ${e(c.secondary)}</span>` : ""}</div>
    <div><h3>Next recipe</h3>${bits ? `<div class="note">${e(bits)}</div>` : ""}
      <div class="plan-text">${e(nr.plan || "")}</div>${nr.notes ? `<p style="margin:6px 0 0">${e(nr.notes)}</p>` : ""}</div>
    ${c.cues?.length ? `<div><h3>Cues</h3><div class="cues">${c.cues.map((q) => `<b>${e(q.at)}</b><span>${e(q.say)}</span>`).join("")}</div></div>` : ""}
    ${c.filmNext ? `<p class="note">Film next time: ${e(c.filmNext)}</p>` : ""}
    <div class="controls"><button id="useRecipe" class="primary">Use this recipe for my next brew</button>
      <span class="status" id="useStatus"></span></div>
  </div>`;
  out.classList.remove("hidden");
  $("useRecipe").onclick = () => {
    if (nr.plan && parsePlan(nr.plan).length) $("plan").value = nr.plan;
    if (nr.doseG) $("dose").value = nr.doseG;
    if (nr.pourRateGs > 0) $("targetRate").value = nr.pourRateGs;
    state.cues = (c.cues || []).filter((q) => Number.isFinite(parseTime(q.at)) && q.say)
      .sort((a, b) => parseTime(a.at) - parseTime(b.at));
    saveSettings();
    $("useStatus").textContent = `Plan${state.cues.length ? " and cues" : ""} loaded${nr.grind ? `. Set the grinder to ${nr.grind}` : ""}${nr.waterC ? ` and the kettle to ${nr.waterC} °C` : ""}.`;
  };
  if (past) $("coachStatus").textContent = "";
}

// ------------------------------------------------------------------ wiring
$("connect").onclick = async () => {
  try { onConnected(await connectBle()); } catch (err) {
    console.error("connect failed", err);
    setStatus(err && err.name === "NotFoundError" ? "No scale chosen"
      : `Could not connect: ${(err && (err.message || err.name)) || String(err)}`);
  }
};
$("demo").onclick = () => {
  const speed = Number(new URLSearchParams(location.search).get("speed")) || 1;
  const sim = new SimScale(onBytes, speed);
  sim.speed = speed;
  onConnected(sim);
};
$("disconnect").onclick = () => state.link?.disconnect();
$("start").onclick = startBrew;
$("stop").onclick = stopBrew;
$("tare").onclick = () => send(CMD.tare);
$("reset").onclick = () => send(CMD.timerReset);
$("smoothing").onchange = (e) => send(CMD.flowSmoothing, e.target.checked ? 1 : 0);
for (const id of ["plan", "dose", "name", "autostart", "targetRate"]) $(id).addEventListener("change", saveSettings);
$("dlJson").onclick = () => {
  if (!state.last) return;
  const stored = loadHistory().find((b) => (b.id || b.date) === state.lastId);
  download(exportFileName(state.last, "json"), JSON.stringify(stored || toExportJson(state.last), null, 1), "application/json");
};
$("dlCsv").onclick = () => state.last && download(exportFileName(state.last, "csv"), toCsv(state.last), "text/csv");
$("history").onclick = (e) => {
  const h = loadHistory();
  const dl = e.target.dataset.dl, del = e.target.dataset.del, view = e.target.dataset.view;
  if (view !== undefined) showStoredCoaching(h[view]);
  if (dl !== undefined) { const b = h[dl]; download(exportFileName({ startedAt: b.date }, "json"), JSON.stringify(b, null, 1), "application/json"); }
  if (del !== undefined && confirm("Delete this brew from the history?")) { h.splice(del, 1); saveHistory(h); renderHistory(); }
};

if (!("bluetooth" in navigator)) { $("unsupported").classList.remove("hidden"); $("connect").disabled = true; }
loadSettings();
initCoach();
renderHistory();
requestAnimationFrame(render);
