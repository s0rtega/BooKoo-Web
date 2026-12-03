import {
  SERVICE, CHAR_COMMAND, CHAR_DATA, CMD, command, parseNotification, weightPacket,
  parsePlan, pacing, fmtTime, toExportJson, toCsv, exportFileName,
} from "./protocol.js";

const $ = (id) => document.getElementById(id);
const HISTORY_KEY = "pourover-coach-history";
const SETTINGS_KEY = "pourover-coach-settings";
const POUR_FLOW = 0.8;           // g/s that counts as pouring
const AUTOSTART_GRAMS = 1.0;     // weight that triggers an armed brew
const MAX_BREW_S = 15 * 60;

// ------------------------------------------------------------------ state
const state = {
  link: null,            // {write(bytes), disconnect(), name}
  live: { grams: null, flow: null, battery: null, smoothing: false },
  armed: false,          // waiting for water to start recording
  rec: null,             // current session {startedAt, t0, points, events, ...}
  last: null,            // last finished session
  plan: [],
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
      this.raw = this.rawAt(t) + (Math.random() - 0.5) * 0.05;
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
    planText: $("plan").value.trim(), scale: state.link?.name || "",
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
  addHistory(rec);
  showResult(rec);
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
  $("summary").innerHTML = html;
  $("result").classList.remove("hidden");
}

const cls = (diff) => (Math.abs(diff) <= 5 ? "ok" : Math.abs(diff) <= 15 ? "warn" : "bad");

// ------------------------------------------------------------------ history & files
function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; } catch { return []; }
}

function addHistory(rec) {
  const h = loadHistory();
  h.unshift(toExportJson(rec));
  localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(0, 30)));
  renderHistory();
}

function renderHistory() {
  const h = loadHistory();
  $("history").innerHTML = h.length ? h.map((b, i) => {
    const total = Math.max(0, ...b.points.map((p) => p.weight));
    const end = b.points.length ? b.points[b.points.length - 1].time : 0;
    const d = new Date(b.date);
    return `<tr><td>${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${escapeHtml(b.name || "–")}</td><td>${total.toFixed(0)} g</td><td>${fmtTime(end).slice(0, -2)}</td>
      <td><button data-dl="${i}">.json</button> <button data-del="${i}" title="Delete">✕</button></td></tr>`;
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
    $("flow").textContent = L.flow === null ? "–" : Math.max(0, L.flow).toFixed(1);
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
  const p = pacing(state.plan, t, state.live.grams);
  if (!p.next) {
    el.innerHTML = `<span class="big">Plan done</span><span>${state.live.grams.toFixed(0)} g of ${p.target} g · let it draw down, then Stop.</span>`;
    return;
  }
  const d = p.diff;
  const rate = p.neededRate === null ? "" : `<span>pour ≈ <b>${p.neededRate.toFixed(1)} g/s</b> to hit ${p.next.g} g by ${fmtTime(p.next.t).slice(0, -2)}</span>`;
  el.innerHTML = `<span class="big ${cls(d)}">${d >= 0 ? "+" : ""}${d.toFixed(0)} g</span>
    <span>target now ${p.target.toFixed(0)} g</span>${rate}`;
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
  const fMax = Math.max(6, ...pts.map((p) => p.flow)) * 1.15;
  const X = (t) => L + (t / tMax) * (W - L - R);
  const Yg = (g) => H - B - (g / gMax) * (H - T - B);
  const Yf = (f) => H - B - (Math.max(0, f) / fMax) * (H - T - B);
  c.font = "11px system-ui"; c.fillStyle = col("--muted"); c.strokeStyle = col("--line"); c.lineWidth = 1;
  const step = tMax > 150 ? 30 : 15;
  for (let s = 0; s <= tMax; s += step) {
    c.beginPath(); c.moveTo(X(s), T); c.lineTo(X(s), H - B); c.stroke();
    c.fillText(fmtTime(s).slice(0, -2), X(s) - 12, H - 7);
  }
  for (let g = 0; g <= gMax; g += gMax > 200 ? 50 : 25) c.fillText(`${g}`, 6, Yg(g) + 4);
  for (let f = 0; f <= fMax; f += 2) c.fillText(`${f}`, W - R + 8, Yf(f) + 4);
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
  line("flow", Yf, col("--flow"), 1.5);
  line("g", Yg, col("--weight"), 2.5);
  if (state.rec) { c.strokeStyle = col("--muted"); c.beginPath(); c.moveTo(X(tNow), T); c.lineTo(X(tNow), H - B); c.stroke(); }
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
  const dose = Number($("dose").value);
  const last = state.plan.at(-1);
  $("ratio").value = last ? `${last.g} g${dose ? ` · 1:${(last.g / dose).toFixed(1)}` : ""}` : "";
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ plan: $("plan").value, dose: $("dose").value,
    name: $("name").value, autostart: $("autostart").checked }));
  state.dirty = true;
}

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (s) {
      if (s.plan) $("plan").value = s.plan;
      if (s.dose) $("dose").value = s.dose;
      if (s.name) $("name").value = s.name;
      $("autostart").checked = s.autostart !== false;
    }
  } catch { /* defaults */ }
  saveSettings();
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
for (const id of ["plan", "dose", "name", "autostart"]) $(id).addEventListener("change", saveSettings);
$("dlJson").onclick = () => state.last && download(exportFileName(state.last, "json"), JSON.stringify(toExportJson(state.last), null, 1), "application/json");
$("dlCsv").onclick = () => state.last && download(exportFileName(state.last, "csv"), toCsv(state.last), "text/csv");
$("history").onclick = (e) => {
  const h = loadHistory();
  const dl = e.target.dataset.dl, del = e.target.dataset.del;
  if (dl !== undefined) { const b = h[dl]; download(exportFileName({ startedAt: b.date }, "json"), JSON.stringify(b, null, 1), "application/json"); }
  if (del !== undefined && confirm("Delete this brew from the history?")) { h.splice(del, 1); localStorage.setItem(HISTORY_KEY, JSON.stringify(h)); renderHistory(); }
};

if (!("bluetooth" in navigator)) { $("unsupported").classList.remove("hidden"); $("connect").disabled = true; }
loadSettings();
renderHistory();
requestAnimationFrame(render);
