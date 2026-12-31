import {
  SERVICE, CHAR_COMMAND, CHAR_DATA, CMD, command, parseNotification, weightPacket,
  parsePlan, parseTime, pacing, fmtTime, toExportJson, toCsv, exportFileName, powderWeightCommand,
  timerResponse, powderPacket,
} from "./protocol.js";
import { analyseBrew, brewSummary, BAND, LIFT_DROP, ANALYSIS_VERSION } from "./analysis.js";
import { coachBrew, historyEntry, readBeanLabel, DEFAULT_PLAN } from "./coach.js";
import { COFFEE_FIELDS, daysOffRoast, restNote, coffeeTitle, coffeeStats, coffeeForCoach, mergeLabel } from "./coffees.js";
import { TASTING_STEPS, FLAVOUR_GROUPS, TRAINING } from "./tasting.js";
import { BrewCamera, cameraSupported, pickMime } from "./video.js";
import { Beeper } from "./sounds.js";
import { pourSteps, cuesFromPlan, scaleRecipe, withHolds, planFromSteps, steadyWeight, doseAdvice, PourGuide, paceTone,
  withEditedPlan, lastActionAt, TareKeeper } from "./guide.js";
import { SteadyWeight } from "./steady.js";
import { timelineOf, StepGuide, kettlePlan, tightGaps, cooledTo, mm } from "./steps.js";
import { BrewScreen } from "./brewscreen.js";
import { DRILLS, scoreSteady, StopDrill, scoreStops, scorePulses, practiceStats } from "./practice.js";
import { TIERS, compactHistory, brewTotal, buildBackup, planRestore, backupDue } from "./storage.js";
import { GRINDERS, grinderSetting, kultraDial } from "./grinders.js";
import { DRIPPERS, dripperName, normalizeRecipe, recipeWater, recipeLink, recipesFromHash, recipeFromCoaching, byDripper } from "./recipes.js";
import { SENSORY, VARIABLES, sensoryWords, parseValues, diffBrews, describeChanges,
  experimentWarnings, nextValue, experimentRows, resummarise } from "./brewlog.js";

const $ = (id) => document.getElementById(id);
const HISTORY_KEY = "pourover-coach-history";
const SETTINGS_KEY = "pourover-coach-settings";
const KEY_KEY = "pourover-coach-api-key";
const PROFILE_KEY = "pourover-coach-profile";
const EXP_KEY = "pourover-coach-experiment";
const COFFEES_KEY = "pourover-coach-coffees";
const RECIPES_KEY = "pourover-coach-recipes";
const PRACTICE_KEY = "pourover-coach-practice";
const BACKUP_KEY = "pourover-coach-backup";
const LIVE_KEY = "pourover-coach-live"; // the brew in progress, so a reload doesn't lose it
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const POUR_FLOW = 0.8;           // g/s that counts as pouring
const MAX_BREW_S = 15 * 60;
const APP_VERSION = "2026-12-31 · calmer start screen";

const NEW_UI = new URLSearchParams(location.search).get("ui") === "new"; // the new app, on trial at its own link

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
  sensory: {},           // the tasting form: {strength: -1, sweetness: 4, …}
  tags: new Set(),       // flavour tags
  exp: null,             // the current dial-in experiment {id, variable, values, coffee, startedAt, done}
  expValue: null,        // the experiment value the next brew uses
  dirty: true,
  ui: null,              // the new app (?ui=new, shell.js), when it runs on top of this page
  brewR: null, extra: null, timer: false, // set by it for one brew: the exact recipe, what to store with the brew, no scale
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
  // The scale's own auto-timer events (and the dose set on the scale) may come on the command characteristic.
  state.ff12 = false;
  try {
    cmdChar.addEventListener("characteristicvaluechanged", (e) => {
      const v = e.target.value;
      onBytes(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    });
    await cmdChar.startNotifications();
    state.ff12 = true;
  } catch { /* this scale or browser doesn't notify there: the app's own start and stop detection is enough */ }
  device.addEventListener("gattserverdisconnected", () => onDisconnected("Scale disconnected"));
  let queue = Promise.resolve();
  // Write the way the characteristic says it accepts (with a reply when it can: the phone then knows the scale got
  // it), one at a time and a little apart: commands sent back to back (reset, then start) can be dropped.
  const props = cmdChar.properties || {};
  const withReply = props.write || !props.writeWithoutResponse;
  const writeOne = (bytes) => withReply && cmdChar.writeValueWithResponse ? cmdChar.writeValueWithResponse(bytes)
    : !withReply && cmdChar.writeValueWithoutResponse ? cmdChar.writeValueWithoutResponse(bytes) : cmdChar.writeValue(bytes);
  scaleLog(`connected: commands ${withReply ? "with" : "without"} reply (write ${!!props.write}, without reply ${!!props.writeWithoutResponse}), FF12 notify ${state.ff12}`);
  return {
    name: device.name || "BOOKOO scale",
    // GATT allows one operation at a time: serialise writes
    write: (bytes) => (queue = queue.then(() => writeOne(bytes))
      .catch((err) => { scaleLog(`command ${bytes[2]?.toString(16)} failed: ${err?.name || ""} ${err?.message || err}`); setStatus(`The scale didn't take a command (${err?.name || "error"}). Reconnect if it keeps happening.`); })
      .then(() => new Promise((ok) => setTimeout(ok, 150)))),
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
    this.raw = 0; this.offset = 0; this.pourStart = null; this.base = 0;
    this.pours = SimScale.POURS; this.liftAt = SimScale.POURS.at(-1)[1] + 30;
    this.timerMs = 0; this.timerRunning = false; this.smoothing = false;
    this.lastRaw = 0; this.flow = 0;
    this.prevNow = performance.now();
    this.iv = setInterval(() => this.tick(), 100 / speed);
  }
  // [start s, end s, cumulative g] relative to when the demo "barista" starts pouring
  static POURS = [[0, 10, 45], [45, 65, 120], [75, 95, 180], [105, 125, 230], [135, 170, 300]];
  rawAt(t) {
    let g = 0;
    for (const [a, b, target] of this.pours) {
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
      this.raw = this.base + this.rawAt(t + 0.35 * Math.sin(t * 2.1)) + (Math.random() - 0.5) * 0.05;
      if (this.setup) this.raw += 20; // ?setup=1: the coffee went in after the tare (see below)
      // 30 s after the last step the barista lifts off a 110 g dripper with 20 g of coffee holding 42 g of water
      if (t > this.liftAt) this.raw -= 172;
    }
    const inst = dt > 0 ? (this.raw - this.lastRaw) / dt : 0;
    this.flow = this.flow * 0.6 + inst * 0.4;
    this.lastRaw = this.raw;
    this.onBytes(weightPacket({ ms: this.timerMs, grams: this.raw - this.offset, flow: Math.max(-9, this.flow),
      battery: 87, smoothing: this.smoothing }));
  }
  write(bytes) {
    const [, , cmd, d1] = bytes;
    // ?scalemode=weight or ?scalemode=auto: a scale that ignores the timer commands, as a real one does in those modes
    const mode = new URLSearchParams(location.search).get("scalemode");
    if (mode && [CMD.timerStart, CMD.timerReset, CMD.timerStop].includes(cmd)) { if (mode === "auto") this.timerRunning = true; return; }
    if (cmd === CMD.powderWeight) setTimeout(() => this.onBytes(powderPacket(((bytes[3] << 8) | bytes[4]) / 10)), 200);
    if (cmd === CMD.tare || cmd === CMD.tareAndStart) this.offset = this.raw;
    if (cmd === CMD.timerStart || cmd === CMD.tareAndStart) this.timerRunning = true;
    if (cmd === CMD.timerStop) this.timerRunning = false;
    if (cmd === CMD.timerReset || cmd === CMD.tareAndStart) this.timerMs = 0;
    if (cmd === CMD.flowSmoothing) this.smoothing = d1 === 1;
    // after a tare the demo barista starts pouring 2 s later: the loaded recipe, or the water into the server at the end
    if ((cmd === CMD.tare || cmd === CMD.tareAndStart) && !state.rec) {
      const tl = state.screenTl;
      if (state.bypass) { this.pours = [[0, 12, state.bypass.addG]]; this.liftAt = 1e9; }
      else if (tl) { this.pours = tl.pours.map((p) => [p.at, p.end, p.to]); this.liftAt = Math.max(...tl.items.map((x) => x.end || x.at)) + 30; }
      this.base = this.raw; this.pourStart = null;
      clearTimeout(this.startTimer);
      // ?setup=1 replays a real mistake: coffee tipped in 1 s after the tare, the dripper lifted off at 5 s
      // for 3 s, the first water at 12 s
      if (new URLSearchParams(location.search).has("setup") && !this.setupDone) {
        this.setupDone = true;
        const at = (s, f) => setTimeout(f, s * 1000 / this.speed);
        at(1, () => { this.raw = this.base + 20; });
        at(5, () => { this.raw = this.base - 405; });
        at(8, () => { this.raw = this.base + 20; });
        this.startTimer = setTimeout(() => { this.setup = true; this.pourStart = performance.now(); }, 12000 / this.speed);
        return Promise.resolve();
      }
      this.startTimer = setTimeout(() => { this.pourStart = performance.now(); }, 2000 / this.speed);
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
    else if (p.type === "powder") onScaleDose(p.grams);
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
  timerCheckTick(p.ms);
  if (!state.batteryWarned && p.battery > 0 && p.battery < 20) {
    state.batteryWarned = true;
    if (!state.rec) setStatus(`Scale battery at ${p.battery}%: charge it soon, or it may switch off mid-brew.`);
  }
  L.at = performance.now();
  if (L.smoothing !== p.smoothing) { L.smoothing = p.smoothing; $("smoothing").checked = p.smoothing; }
  if (state.armed) armedTick(L.grams);
  if (state.practice) practiceTick(L.grams);
  if (state.weigh) {
    state.weigh.samples.push({ at: performance.now(), g: L.grams });
    if (state.weigh.samples.length > 60) state.weigh.samples.shift();
  }
  if (state.rec && !state.timer) {
    const t = (performance.now() - state.rec.t0) / 1000 * state.rec.speed;
    if (state.rec.lostAt != null) scaleBack(t);
    state.tare?.reading(performance.now(), L.grams);
    state.rec.points.push({ t, g: waterG(), flow: L.flow, ms: p.ms });
    // the guide counts only what can be water; the screen's big number stays the scale's own reading
    state.steady ??= new SteadyWeight(); state.steady.update(t, waterG(), state.sgNow?.phase === "action");
    if (t > MAX_BREW_S) stopBrew();
    speakDueCues(state.sg ? t - state.sg.delay : t); // the steps move when a pour runs late
    guideStep(t);
    if (state.rec) checkLift(t);
  }
  state.dirty = true;
}

// Lifting the dripper off at the end makes the weight fall a lot and stay down: stop the brew by itself.
// Only near the end (plan done and no valve move or swirl left, or Bed dry tapped), and without Bed dry only after
// 8 s, so lifting the dripper to swirl doesn't stop it.
function checkLift(t) {
  const rec = state.rec, g = waterG();
  rec.maxG = Math.max(rec.maxG || 0, calmG()); // a push on the lever isn't water: it can't raise the level a lift is measured from
  const nearEnd = rec.dryAt != null || !state.plan.length || (state.sg ? state.sgNow?.phase === "drain" || t >= state.plan.at(-1).t + 60 : false) || !state.sg && t >= Math.max(state.plan.at(-1).t - 5, (lastActionAt(state.cues) ?? -10) + 5);
  if (rec.maxG < LIFT_DROP + 5 || !nearEnd || g >= rec.maxG - LIFT_DROP) { rec.liftSeen = null; return; }
  rec.liftSeen ??= t;
  if (t - rec.liftSeen >= (rec.dryAt != null ? 3 : 8)) stopBrew();
}

function onAutoEvent(p) {
  const rec = state.rec;
  if (rec) rec.events.push({ event: p.event, t: (performance.now() - rec.t0) / 1000 * rec.speed, grams: p.grams, result: p.result });
  state.autoEvents = (state.autoEvents || 0) + 1;
  // the scale's own auto-start can fire on a bump: the app starts only on water it has seen (armedTick)
  // a "stopped" from the scale's own auto mode is only logged: with "flow stops" it would end the brew at the bloom pause
}

// ------------------------------------------------------------------ brew flow
function send(cmd, d1, d2) { state.link?.write(command(cmd, d1, d2)); }

/** Before recording: what's loaded, and the set-up in the right order. The clock then starts on the first water. */
function showPreBrew() {
  if (!state.link || state.rec || state.armed) return;
  saveSettings();
  const e = escapeHtml, r = loadRecipes().find((x) => x.id === state.recipeId);
  const edited = r && (r.plan !== $("plan").value.trim() || (r.doseG && r.doseG !== Number($("dose").value)));
  const dose = Number($("dose").value) || null, water = state.plan.at(-1)?.g;
  const box = $("preBrew"), tl = usesScreen() ? timelineOf(brewRecipe()) : null, kp = tl && kettlePlan(tl), cup = kp && Object.values(kp.cups)[0];
  const cools = tl?.items.some((x) => x.kind === "water"), gaps = tl ? tightGaps(tl, dose) : [];
  box.innerHTML = `<b>Before you start</b>
    <div class="note" style="margin:4px 0">Recipe: <b>${r ? e(r.name) + (edited ? " (edited)" : "") : "your own plan"}</b>
      · ${dose ? `${dose} g coffee` : "no dose set"}${water ? ` · ${water} g water` : ""}<br><span class="plan-text">${e(effectivePlanText())}</span></div>
    <ol class="steps" style="margin:6px 0">
      <li>Rinse the paper in the dripper and pour the rinse water away.</li>
      ${cup ? `<li><b>After the rinse, put ${kp.fill} g of water in the kettle</b> (weigh it) and heat it to ${tl.start.waterC} °C. Put <b>${cup} g of room-temperature water in a cup</b>:
        the guide says when to add it. When you do, switch off the kettle's hold temperature, or it heats back up.</li>`
        : cools ? `<li>This recipe changes to cooler water partway: have it ready.</li>` : ""}
      <li>Server on the scale, dripper on top, <b>coffee in</b>, bed levelled.${tl?.start.valve ? ` Valve <b>${tl.start.valve}</b>.` : ""}</li>
      <li>Hands off the scale. <b>Ready</b> tares it to 0 with everything on it.</li>
      <li>Then pour: the clock starts by itself when the water lands, not before.</li>
    </ol>${gaps.length ? `<p class="note" style="margin:0 0 6px"><b>Tight timing in this recipe:</b> ${e(gaps.join(" "))}</p>` : ""}
    <div class="controls"><button id="preReady" class="primary">Ready: tare and wait for water</button><button id="preCancel">Cancel</button></div>`;
  box.classList.remove("hidden");
  primeAudio(); // inside the tap, so the tones can play later
  $("preReady").onclick = () => { box.classList.add("hidden"); startBrew(); };
  $("preCancel").onclick = () => box.classList.add("hidden");
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ------------------------------------------------------------------ the full-screen guide
/** The new pouring screen, unless it's switched off (the box beside Start, or ?ui=old) or there is no plan to follow. */
const usesScreen = () => !!state.ui || $("fullGuide").checked && new URLSearchParams(location.search).get("ui") !== "old" && state.plan.length > 0;
/** What is about to be brewed, as one recipe: the loaded one if its plan wasn't edited, else the plan box and its cues. */
function brewRecipe() {
  if (state.brewR) return state.brewR;
  const r = activeRecipe(), plan = $("plan").value.trim(), same = r && r.plan === plan;
  return { dripper: $("dripper").value, doseG: Number($("dose").value) || null, plan, cues: state.cues, pourRateGs: state.targetRate,
    waterC: r?.waterC || null, ...(same ? { steps: r.steps, notes: r.notes } : {}) };
}
const screen = new BrewScreen($("brew"), (a) => SCREEN_ACTS[a]?.());
const brewT = () => (performance.now() - state.rec.t0) / 1000 * state.rec.speed;
const scaleLive = () => !!state.link && !state.timer && performance.now() - (state.live.at ?? 0) < 3000;
const SCREEN_ACTS = {
  cancel: () => stopBrew(), stop: () => stopBrew(), tare: () => $("tare").onclick(), dry: () => markDry(),
  undo: () => { if (state.rec) { state.rec.dryAt = null; state.rec.liftSeen = null; $("dry").textContent = "Bed dry"; } },
  skip: () => { if (state.rec) { state.sg.skip(brewT(), calmG()); state.guide?.skip(); } },
  tones: () => { $("tones").checked = !$("tones").checked; saveSettings(); },
  page: () => { screen.hide(); updateBar(); },
  reconnect: () => $("connect").onclick(),
  go: () => startCount(),
  done: () => { state.bypass = null; closeScreen(); if (state.ui) state.ui.settle(); else if (state.last) $("result").scrollIntoView({ block: "start" }); },
};
$("brewBar").onclick = () => { openScreen(); };

function openScreen() {
  screen.show(); updateBar();
  // Back would leave the page and lose the brew: it closes nothing while a brew runs
  history.scrollRestoration = "manual";
  if (!history.state?.brew) history.pushState({ brew: true }, "");
  cancelAnimationFrame(state.screenRaf);
  const loop = () => { if (!screen.open) return; paintScreen(); state.screenRaf = requestAnimationFrame(loop); };
  loop();
}
function closeScreen() {
  screen.hide(); state.screenTl = null; updateBar();
  if (history.state?.brew) { state.leaving = true; history.back(); }
}
addEventListener("popstate", () => {
  if (state.leaving) { state.leaving = false; state.ui?.settle(); return; }
  if (!state.screenTl || (state.ui && !screen.open)) return; // in the new app you can look around while a brew runs
  if (state.rec || state.armed) { history.pushState({ brew: true }, ""); if (!screen.open) openScreen(); screen.toast("Still brewing. Use Stop to end it."); }
  else SCREEN_ACTS.done();
});
function updateBar() {
  const on = !!state.screenTl && !!(state.rec || state.armed) && !screen.open;
  $("brewBar").classList.toggle("hidden", !on);
  if (on) $("brewBar").textContent = `Brew in progress${state.rec ? ` ${mm(Math.floor(brewT()))}` : ""} · Return`;
}
function paintScreen() {
  const rec = state.rec, L = state.live, phase = state.bypass ? "bypass" : !rec ? (state.countAt ? "count" : "armed") : rec.dryAt != null ? "lift" : "brew";
  if (phase === "brew" && !state.sgNow) state.sgNow = state.sg.update(brewT(), calmG(), 0, scaleLive());
  screen.paint({ phase, out: state.sgNow, guide: state.sg, tl: state.sg.tl, kp: state.kp, t: rec ? brewT() : 0,
    grams: rec ? calmG() : 0, reading: L.grams, moving: shaking() && brewT() - state.steady.since > 0.4, shift: rec ? Math.round((rec.baselineG - (state.tare?.offset || 0)) * 10) / 10 : 0,
    flow: Math.max(0, L.flowS ?? 0), live: scaleLive(), link: !!state.link, dose: rec?.dose || Number($("dose").value) || null, dryAt: rec?.dryAt,
    addG: state.bypass?.addG, warnG: state.arm?.warned ? L.grams : 0, tones: $("tones").checked, awake: $("wakeNote").classList.contains("hidden"),
    timer: state.timer, ui: !!state.ui, count: state.countAt ? (state.countAt - performance.now()) / 1000 : null,
    camera: !$("camOn").checked ? null : cam?.recording ? "on" : "off" });
}

// The scale can drop out, and a reload always drops it (Bluetooth has to be tapped again): the brew goes on by the clock.
setInterval(() => {
  if (!state.rec || !state.screenTl) return;
  updateBar();
  const t = brewT();
  if (!scaleLive()) {
    if (state.rec.lostAt == null && !state.timer) { state.rec.lostAt = t; state.rec.lostG = waterG(); scaleLog(`no weight from ${mm(t)}`); }
    guideStep(t);
    if (t > MAX_BREW_S) stopBrew();
  }
}, 200);
function scaleBack(t) {
  const rec = state.rec;
  rec.gaps = [...(rec.gaps || []), { from: Math.round(rec.lostAt * 10) / 10, to: Math.round(t * 10) / 10 }];
  // it was switched off and on: it starts again from 0 with everything on it
  if (Math.abs(state.live.grams) < 2 && rec.lostG > 10) state.tare.offset += rec.lostG - waterG();
  rec.lostAt = null;
  scaleLog(`weight back at ${mm(t)}`);
}
/** Kept on the phone while a brew runs, points thinned to 2 a second. */
function saveLive() {
  if (!state.rec || !state.screenTl) return;
  let last = -1;
  const points = state.rec.points.filter((p) => (p.t - last >= 0.5 ? ((last = p.t), true) : false)).map((p) => ({ t: +p.t.toFixed(2), g: +p.g.toFixed(2), flow: +(+p.flow).toFixed(2), ms: p.ms }));
  store.set(LIVE_KEY, JSON.stringify({ rec: { ...state.rec, points }, sg: state.sg.save(), kp: state.kp, offset: state.tare?.offset || 0, cueIdx: state.cueIdx, cues: state.cues, plan: state.plan, timer: state.timer }));
}
setInterval(saveLive, 5000);
addEventListener("pagehide", saveLive);
document.addEventListener("visibilitychange", () => { if (document.hidden) saveLive(); });
/** After a reload in the middle of a brew: carry on by the clock, or save what there is if it was a while ago. */
function restoreLive() {
  const o = loadJson(LIVE_KEY, null);
  store.del(LIVE_KEY);
  if (!o?.rec || !o.sg || !(o.rec.points?.length || o.timer)) return;
  const away = (Date.now() - Date.parse(o.rec.startedAt)) / 1000 * o.rec.speed;
  const rec = { ...o.rec, t0: performance.now() - (Date.now() - Date.parse(o.rec.startedAt)) };
  if (!(away >= 0 && away < MAX_BREW_S)) { if (rec.points.length >= 5 || o.timer) { state.last = rec; state.lastId = addHistory(rec).id; setStatus("The brew that was interrupted is saved in History."); } return; }
  state.timer = !!o.timer;
  state.rec = rec; state.sg = StepGuide.load(o.sg); state.sgNow = null; state.kp = o.kp; state.screenTl = state.sg.tl; state.guide = null;
  state.steady = null; state.tare = new TareKeeper(); state.tare.offset = o.offset; state.live.grams = (rec.points.at(-1)?.g || 0) + rec.baselineG - o.offset;
  state.cueIdx = o.cueIdx; state.cues = o.cues; state.plan = o.plan; state.paceMem = {};
  toggleBrewButtons(true); keepScreenOn(true);
  openScreen(); screen.toast("The page reloaded. Your brew is still running.");
}

function startBrew() {
  flushTaste(); // the last brew's rating, if it wasn't saved yet
  endWeigh();
  state.videoLog = [];
  state.scaleLog = (state.scaleLog || []).filter((l) => l.startsWith("connected")); state.timerHint = null;
  if (state.practice) finishPractice(true);
  primeAudio();
  state.guide = state.plan.length ? new PourGuide(state.plan) : null;
  state.guideNow = null; state.paceMem = {};
  saveSettings();
  state.sg = state.sgNow = state.screenTl = state.bypass = null;
  if (usesScreen()) { const tl = timelineOf(brewRecipe()); state.screenTl = tl; state.kp = kettlePlan(tl); state.sg = new StepGuide(tl); }
  if (Number($("dose").value) > 0) { // ratio on the scale (firmware ≥ 4, ratio mode): the scale echoes the dose when it takes it
    const dose = Number($("dose").value);
    state.doseSent = { g: dose, ok: false };
    state.link?.write(powderWeightCommand(dose));
    setTimeout(() => { if (state.doseSent?.g === dose && !state.doseSent.ok) scaleLog(`dose ${dose} g sent, the scale didn't echo it (ratio needs firmware 4.0+ and ratio mode)`); }, 3000);
  }
  primeSpeech();
  state.last = null;
  $("result").classList.add("hidden");
  $("videoOut").classList.add("hidden");
  // the clock never starts on the button: it starts on the first water
  send(CMD.tare);
  send(CMD.timerReset);
  state.armed = true;
  state.arm = { zeroSeen: false, buf: [], warned: false, tares: [new Date().toISOString()] };
  setStatus(state.timer ? "Timer only." : "Tared. Waiting for water…");
  toggleBrewButtons(true);
  keepScreenOn(true);
  if ($("camOn").checked) startVideo();
  if (state.sg) openScreen();
}

/** A brew without the scale: five seconds to pick up the kettle, then the clock starts. */
function startCount() {
  if (!state.timer || !state.armed || state.countAt) return;
  state.countAt = performance.now() + 5000;
  state.countT = setTimeout(() => { state.countAt = null; if (state.armed) beginRecording(false); }, 5000);
}

/**
 * Armed: wait for the first water. Water is a sustained rise: up at least 0.4 g in each of the last two half
 * seconds, and not more than 8 g in either (tipping the coffee in is a 20 g jump that stops; a bump comes back
 * down; a lift goes negative). The clock starts where that rise began, so 0:00 is the first water.
 */
function armedTick(g) {
  const A = state.arm, speed = state.link?.speed || 1;
  const now = performance.now(), at = now / 1000 * speed;
  // the tare takes a moment: only watch once the scale has read ~0
  if (!A.zeroSeen) { if (Math.abs(g) < 0.5) { A.zeroSeen = true; A.buf = []; } else return; }
  A.buf.push({ at, now, g });
  while (A.buf.length && A.buf[0].at < at - 4) A.buf.shift();
  const near = (dt) => A.buf.reduce((b, p) => (Math.abs(p.at - (at - dt)) < Math.abs(b.at - (at - dt)) ? p : b), A.buf[0]);
  const p1 = near(1), p05 = near(0.5);
  if (at - A.buf[0].at >= 0.9) {
    const r1 = p05.g - p1.g, r2 = g - p05.g;
    if (r1 >= 0.4 && r2 >= 0.4 && r1 <= 8 && r2 <= 8) {
      // back up to where the weight left its resting level
      const i = A.buf.indexOf(p1);
      let k = i;
      while (k > 0 && A.buf[k - 1].g < A.buf[k].g - 0.1) k--;
      const rest = A.buf.filter((p) => p.at >= A.buf[k].at - 1.5 && p.at <= A.buf[k].at).map((p) => p.g).sort((a, b) => a - b);
      const base = rest[Math.floor(rest.length / 2)] ?? 0;
      return beginRecording(true, A.buf.slice(k), Math.abs(base) > 1 ? Math.round(base * 10) / 10 : 0);
    }
  }
  // something heavy and steady on the scale, but no water: probably the coffee went in after the tare
  const win = A.buf.filter((p) => p.at >= at - 2);
  const steady = win.length > 5 && Math.max(...win.map((p) => p.g)) - Math.min(...win.map((p) => p.g)) < 0.5;
  const warn = steady && g >= 3;
  if (warn !== !!A.warned) {
    A.warned = warn;
    const dose = Number($("dose").value) || 0;
    setStatus(!warn ? "Tared. Waiting for water…" : dose && Math.abs(g - dose) <= 3
      ? `Looks like your coffee is on the scale (${g.toFixed(1)} g): tap Tare now, then pour.`
      : `The scale reads ${g.toFixed(1)} g, not 0: tap Tare before you pour.`);
  }
}

function beginRecording(fromWater, lead = [], baselineG = 0) {
  state.armed = false;
  state.steady = null; state.tare = new TareKeeper();
  // one clock: the scale's timer restarts at the first water too
  if (fromWater) { startTimerCheck(); send(CMD.timerReset); send(CMD.timerStart); }
  const speed = state.link?.speed || 1;
  const t0 = lead.length ? lead[0].now : performance.now();
  state.rec = {
    startedAt: new Date(Date.now() - (performance.now() - t0)).toISOString(), t0, speed,
    firstWaterAt: fromWater ? new Date(Date.now() - (performance.now() - t0)).toISOString() : null,
    baselineG, // grams on the scale when the water started (coffee added after the tare): not water
    appVersion: APP_VERSION,
    videoLog: state.videoLog?.length ? [...state.videoLog] : undefined, // camera problems while waiting for the water
    speechLog: state.speechLog?.length ? [...state.speechLog] : undefined,
    scaleLog: state.scaleLog?.length ? [...state.scaleLog] : undefined, // did the scale obey the app's commands
    steps: activeRecipe()?.steps ?? null,
    tareEvents: state.arm?.tares || [],
    points: [], events: [], name: $("name").value.trim(), dose: Number($("dose").value) || null,
    planText: effectivePlanText(), scale: state.link?.name || "", targetRate: state.targetRate,
    coffeeId: $("coffeeSel").value || null,
    dripper: $("dripper").value || null, recipeId: state.recipeId || null,
    doseWeighed: state.doseWeighed != null && Math.abs(state.doseWeighed - Number($("dose").value)) < 0.05,
    dripperG: Number($("dripperG").value) > 0 ? Number($("dripperG").value) : null, dryAt: null,
    ...(state.extra ? { extra: state.extra } : {}),
    experiment: state.extra ? state.extra.experiment || null : state.exp && !state.exp.done && state.expValue != null
      ? { id: state.exp.id, variable: state.exp.variable, value: state.expValue } : null,
  };
  for (const p of lead) state.rec.points.push({ t: (p.now - t0) / 1000 * speed, g: p.g - baselineG, flow: 0, ms: null });
  $("dry").textContent = "Bed dry";
  setStatus(baselineG ? `Recording. ${baselineG} g was on the scale before the water (probably the coffee): it isn't counted as water.`
    : `Recording on ${state.link?.name || "scale"}`);
}

// ------------------------------------------------------------------ did the scale obey?
/** A note about the scale's link, kept in the brew file (scaleLog). */
function scaleLog(msg) {
  const t = state.rec ? `${((performance.now() - state.rec.t0) / 1000).toFixed(1)} s ` : "";
  state.scaleLog = [...(state.scaleLog || []), t + msg].slice(-20);
  if (state.rec) state.rec.scaleLog = state.scaleLog;
}
/** Watch the scale's timer for 3 s after "reset + start": the weight packets' ms show if it obeyed. */
function startTimerCheck() {
  state.timerCheck = { beforeMs: state.lastScaleMs ?? 0, t0: performance.now(), samples: [] };
}
function timerCheckTick(ms) {
  state.lastScaleMs = ms;
  const c = state.timerCheck;
  if (!c) return;
  const now = performance.now();
  if (now - c.t0 > 400) c.samples.push({ at: now, ms }); // give the commands time to arrive
  if (now - c.t0 < 3400) return;
  state.timerCheck = null;
  const r = timerResponse(c.beforeMs, c.samples);
  if (!r.known) return;
  scaleLog(r.hint ? `timer: ${r.reset ? "reset" : "not reset"}, ${r.running ? "running" : "not running"} (ms ${c.beforeMs} → ${c.samples.at(-1)?.ms})` : "timer reset and started with the app");
  if (r.hint && state.rec) { setStatus(r.hint); state.timerHint = r.hint; }
}

function stopBrew() {
  const rec = state.rec, shown = screen.open;
  clearTimeout(state.countT); state.countAt = null;
  if (rec && state.ui && state.sg && rec.dryAt == null && rec.liftSeen == null && !state.sgNow?.poursDone) rec.early = brewT();
  if (rec && state.timer) rec.timer = true;
  state.timer = false;
  state.armed = false;
  state.rec = null;
  send(CMD.timerStop);
  toggleBrewButtons(false);
  keepScreenOn(false);
  setStatus(state.link ? `Connected to ${state.link.name}` : "Not connected");
  const clip = endVideo();
  store.del(LIVE_KEY);
  // water that goes into the server: tare, so the scale (and the big number) count it from 0
  const bypass = rec && state.sg?.tl.bypass && state.link && (rec.dryAt != null || rec.liftSeen != null) ? state.sg.tl.bypass : null;
  if (bypass && screen.open) { state.bypass = bypass; send(CMD.tare); } else closeScreen();
  if (!rec || (rec.points.length < 5 && !rec.timer)) { state.ui?.saved(null, shown); return; }
  if (clip) clip.then((f) => showVideo(f, rec));
  state.last = rec;
  state.lastId = addHistory(rec).id;
  showResult(rec);
  resetTaste();
  if (state.exp && !state.exp.done) { state.expValue = nextValue(state.exp, loadHistory()); saveExperiment(); applyExpValue(); renderExperiment(); }
  state.ui?.saved(state.lastId, shown);
}

function markDry() {
  const rec = state.rec;
  if (!rec) return;
  rec.dryAt = (performance.now() - rec.t0) / 1000 * rec.speed;
  $("dry").textContent = `Dry at ${fmtTime(rec.dryAt).slice(0, -2)} ✓`;
  setStatus("Now lift the dripper off: the brew stops by itself.");
}

function toggleBrewButtons(brewing) {
  $("dry").classList.toggle("hidden", !brewing);
  $("start").classList.toggle("hidden", brewing);
  $("stop").classList.toggle("hidden", !brewing);
}

// ------------------------------------------------------------------ summary
const analyseOpts = (rec) => ({ dose: rec.dose, planText: rec.planText, targetRate: rec.targetRate,
  dryAt: rec.dryAt, dripperG: rec.dripperG });

function showResult(rec) {
  const a = analyseBrew(rec.points, analyseOpts(rec));
  const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  let html = "<table>";
  if (a?.totalTime != null) html += row("Total time", `${fmtTime(a.totalTime).slice(0, -2)} <span class="note">(${a.endSource === "tapped" ? "Bed dry tap" : "dripper lifted"})</span>`);
  if (a?.drawdown != null) html += row("Drawdown after last pour", `${Math.round(a.drawdown)} s`);
  if (a?.drink != null) html += row("Drink", `${a.drink.toFixed(0)} g${a.retained != null ? ` · grounds kept ${a.retained.toFixed(0)} g${rec.dose ? ` (${(a.retained / rec.dose).toFixed(1)}× dose)` : ""}` : ""}`);
  else if (a?.lift && !rec.dripperG) html += row("Drink", `<span class="note">Set “Dripper + wet paper” to get this from the lift.</span>`);
  if (!a) { $("summary").innerHTML = `<p class="note">Too short to measure.</p>`; $("result").classList.remove("hidden"); return; }
  const q = a.quality;
  html += row("Water", `${a.final.toFixed(1)} g${rec.dose ? ` (1:${(a.final / rec.dose).toFixed(1)})` : ""}`);
  html += row("Recorded", fmtTime(a.recorded));
  if (a.lastPourEnd !== null) html += row("Last pour ended", fmtTime(a.lastPourEnd));
  html += row("Pours found", a.pours.length);
  if (a.bloom) html += row("Bloom", `${a.bloom.grams.toFixed(0)} g${a.bloom.ratio ? ` (${a.bloom.ratio.toFixed(1)}× dose)` : ""}`);
  const pourS = a.pours.reduce((x, p) => x + (p.end - p.start), 0);
  if (pourS) html += row("Average pour rate", `${(a.pours.reduce((x, p) => x + p.added, 0) / pourS).toFixed(1)} g/s`);
  for (const cp of a.checkpoints) {
    const d = cp.actual - cp.g;
    html += row(`At ${fmtTime(cp.t).slice(0, -2)}`, `${cp.actual.toFixed(0)} g of ${cp.g} <span class="${cls(d)}">(${d >= 0 ? "+" : ""}${d.toFixed(0)})</span>`);
  }
  const notes = [
    q.baselineSubtracted ? `The recording started ${q.setupS} s before the first water with ${q.baselineG} g already on the scale (probably the coffee, added after the tare). Times are from the first water and the ${q.baselineG} g isn't counted as water.` : "",
    q.movement?.length ? `Movement at ${q.movement.map((m) => fmtTime(m.from).slice(0, -2)).join(", ")} (stirring, a swirl or a push) not counted as water.` : "",
    q.spikesRemoved ? `${q.spikesRemoved} short bump${q.spikesRemoved > 1 ? "s" : ""} (kettle or hand touching the dripper) removed.` : "",
    q.notWater ? "A sudden jump too fast to be water was ignored." : "",
  ].filter(Boolean);
  if (notes.length) html += row("Data check", `<span class="note">${notes.join(" ")}</span>`);
  html += "</table>";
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
  $("resultHint").classList.add("hidden");
  $("resultTitle").textContent = "Last brew";
}

const cls = (diff) => (Math.abs(diff) <= 5 ? "ok" : Math.abs(diff) <= 15 ? "warn" : "bad");

// ------------------------------------------------------------------ history & files
function loadHistory() {
  try { return JSON.parse(store.get(HISTORY_KEY)) || []; } catch { return []; }
}

function saveHistory(h) {
  // keep every brew (up to 500): newest with full curves, older ones thinner, the oldest as summaries only
  for (const tier of TIERS) if (store.set(HISTORY_KEY, JSON.stringify(compactHistory(h, tier)))) return true;
  // still too big (the phone's storage for this site is full): drop the oldest brews, never silently
  const small = compactHistory(h, TIERS.at(-1));
  for (let n = small.length - 1; n > 0; n--) {
    if (store.set(HISTORY_KEY, JSON.stringify(small.slice(0, n)))) {
      setStatus(`Storage full: the ${small.length - n} oldest brews were removed. Back up from History to keep them.`);
      return false;
    }
  }
  return false;
}

function addHistory(rec) {
  const h = loadHistory();
  const entry = toExportJson(rec);
  entry.id = rec.startedAt;
  entry.targetRate = rec.targetRate ?? null;
  entry.dryAt = rec.dryAt ?? null;
  entry.dripperG = rec.dripperG ?? null;
  entry.experiment = rec.experiment || null;
  entry.coffeeId = rec.coffeeId || null;
  entry.dripper = rec.dripper || null;
  entry.recipeId = rec.recipeId || null;
  entry.doseWeighed = !!rec.doseWeighed;
  if (rec.extra?.guest) entry.guest = rec.extra.guest;   // someone else's coffee or kitchen: left out of your results
  if (rec.extra?.creative) entry.creative = rec.extra.creative; // the base of a mixed drink: left out of your results too
  if (rec.extra?.setup) entry.setup = rec.extra.setup;   // grind, kettle and recipe name as set up
  if (rec.early != null) entry.early = Math.round(rec.early); // stopped before the pours were done, at this second
  if (rec.timer) entry.timer = true;
  if (rec.coffeeId) { // the first brew of a sealed bag opens it
    const list = loadCoffees(), c = list.find((x) => x.id === rec.coffeeId);
    if (c && c.status === "sealed") { c.status = "open"; c.opened = rec.startedAt.slice(0, 10); saveCoffees(list); }
  }
  entry.summary = rec.timer ? { timerOnly: true, dose: rec.dose, totalTime: rec.dryAt != null ? mm(rec.dryAt) : null, totalTimeFrom: rec.dryAt != null ? "tapped" : null }
    : brewSummary(analyseBrew(rec.points, analyseOpts(rec)));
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
  if (state.ui) return state.ui.data(); // the new app draws its own
  renderBeans(); renderCoffeeInfo(); // ratings and best recipes per coffee follow the history
  const h = loadHistory();
  $("history").innerHTML = h.length ? h.map((b, i) => {
    const total = brewTotal(b);
    const d = new Date(b.date);
    const rating = b.taste?.rating ? `${b.taste.rating}/10` : "–";
    return `<tr><td>${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${escapeHtml(b.taste?.coffee || b.name || "–")}</td><td>${total.toFixed(0)} g</td><td>${rating}</td>
      <td>${b.points?.length >= 5 ? `<button data-view="${i}">Open</button> ` : `<span class="note" title="Older brews keep their summary, tasting and coaching, not the curve">summary</span> `}<button data-dl="${i}">.json</button> <button data-del="${i}" title="Delete">✕</button></td></tr>`;
  }).join("") : `<tr><td colspan="5" class="note">No brews yet.</td></tr>`;
  renderBackup(h);
}

// ------------------------------------------------------------------ backup
const lastBackupAt = () => store.get(BACKUP_KEY) || null;
const loadJson = (k, fallback) => { try { return JSON.parse(store.get(k)) ?? fallback; } catch { return fallback; } };

function renderBackup(h = loadHistory()) {
  const at = lastBackupAt(), due = backupDue(h, at);
  $("backupInfo").textContent = !h.length ? "" : at
    ? `${h.length} brews stored. Last backup ${new Date(at).toLocaleDateString()}${due.since ? `, ${due.since} brew${due.since > 1 ? "s" : ""} since` : ""}.`
    : `${h.length} brews stored, never backed up.`;
  $("backupNudge").classList.toggle("hidden", !due.nudge);
  $("backupNudge").textContent = due.nudge ? `${due.since} brews since your last backup. Back up from History (bottom of the page) to keep your logbook safe.` : "";
}

async function backupAll() {
  const data = buildBackup({ history: loadHistory(), coffees: loadCoffees(), recipes: loadRecipes(), experiment: loadJson(EXP_KEY, null),
    profile: store.get(PROFILE_KEY) || "", settings: loadJson(SETTINGS_KEY, null), practice: loadJson(PRACTICE_KEY, []) });
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  const name = `pourover-coach-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
  const how = await saveFile(name, JSON.stringify(data));
  store.set(BACKUP_KEY, data.createdAt);
  renderBackup();
  $("backupStatus").textContent = `${how === "panel" ? "Save it with the panel below:" : "Saved"} ${name}: ${data.history.length} brews, ${data.coffees.length} coffees, ${data.recipes.length} recipes. Keep it in Files or iCloud. Your API key is not in it.`;
}

async function restoreFrom(file) {
  let plan;
  try {
    plan = planRestore({ history: loadHistory(), coffees: loadCoffees(), recipes: loadRecipes(), practice: loadJson(PRACTICE_KEY, []),
      profile: store.get(PROFILE_KEY) || "", experiment: loadJson(EXP_KEY, null) }, JSON.parse(await file.text()));
  } catch (err) { $("backupStatus").textContent = err instanceof SyntaxError ? "That file isn't a Pour-Over Coach backup." : err.message; return; }
  const a = plan.added;
  if (!a.brews && !a.coffees && !a.recipes && !a.practice) { $("backupStatus").textContent = "Everything in that backup is already on this phone."; return; }
  if (!confirm(`Add from the backup of ${plan.createdAt.slice(0, 10) || "?"}: ${a.brews} brews, ${a.coffees} coffees, ${a.recipes} recipes, ${a.practice} practice runs? Nothing on this phone is removed or changed.`)) return;
  saveHistory(plan.history); saveCoffees(plan.coffees); saveRecipes(plan.recipes);
  store.set(PRACTICE_KEY, JSON.stringify(plan.practice));
  if (plan.profile && !store.get(PROFILE_KEY)) { store.set(PROFILE_KEY, plan.profile); $("profile").value = plan.profile; }
  if (plan.experiment && !store.get(EXP_KEY)) { store.set(EXP_KEY, JSON.stringify(plan.experiment)); loadExperiment(); renderExperiment(); }
  renderHistory(); renderRecipes(); renderRecipeLoaded();
  $("backupStatus").textContent = `Restored: ${a.brews} brews, ${a.coffees} coffees, ${a.recipes} recipes added.`;
}

// ------------------------------------------------------------------ brew video
let cam = null;

/** What the video shows on top of the camera: time, grams, pour rate and the plan's target. */
function drawOverlay(ctx, w, h) {
  const L = state.live, rec = state.rec;
  const t = rec ? (performance.now() - rec.t0) / 1000 * rec.speed : 0;
  const pace = rec && state.plan.length ? pacing(state.plan, t, waterG()) : null;
  const fs = Math.round(Math.max(w, h) / 26), pad = Math.round(fs * 0.5), bandH = fs * 2 + pad * 3;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(0, h - bandH, w, bandH);
  ctx.fillStyle = "#fff"; ctx.textBaseline = "top";
  ctx.font = `600 ${fs}px -apple-system, system-ui, sans-serif`;
  const g = L.grams == null ? "–" : `${(rec ? waterG() : L.grams).toFixed(1)} g`;
  const f = L.flowS == null ? "–" : `${Math.max(0, L.flowS).toFixed(1)} g/s`;
  ctx.fillText(`${rec ? fmtTime(t) : state.armed ? "waiting for water" : "ready"}   ${g}   ${f}`, pad, h - bandH + pad);
  ctx.font = `${Math.round(fs * 0.75)}px -apple-system, system-ui, sans-serif`;
  const line2 = [pace && `target ${Math.round(pace.target)} g (${pace.diff >= 0 ? "+" : ""}${Math.round(pace.diff)})`,
    rec?.dryAt != null && `bed dry ${fmtTime(rec.dryAt).slice(0, -2)}`, $("name").value.trim()].filter(Boolean).join(" · ");
  ctx.fillText(line2.slice(0, 80), pad, h - bandH + pad * 2 + fs);
  if (cam?.recording) { ctx.fillStyle = "#e5383b"; ctx.beginPath(); ctx.arc(w - pad * 2, pad * 2, pad, 0, 7); ctx.fill(); }
}

const MAX_VIDEO_S = 360; // 6 min: a longer clip held in memory could crash the page on an older iPhone
let videoCap = null, cappedClip = null;

/** Start brew: open the camera if it's off (it is, after a previous brew) and record. */
async function startVideo() {
  cappedClip = null;
  if (!cam?.on) await setCamera(true, cam?.facing); // starts recording itself, since a brew is under way
  else recordNow();
}
/**
 * Say what went wrong with the video, in words and with the technical detail (kept with the brew), and offer
 * the way round it: the Camera app, lined up later with the brew file's firstWaterAt.
 */
function videoProblem(what, err) {
  const detail = typeof err === "object" ? [err?.name, err?.message].filter(Boolean).join(": ") : String(err || "");
  const info = `${what}${detail ? ` (${detail})` : ""} · recorder ${globalThis.MediaRecorder ? `supports ${pickMime() || "no listed format"}` : "missing"}`;
  state.videoLog = [...(state.videoLog || []), info].slice(-10);
  if (state.rec) state.rec.videoLog = state.videoLog;
  else if (!state.armed && state.lastId) updateHistory(state.lastId, { videoLog: state.videoLog }); // kept in the brew's .json
  $("camStatus").innerHTML = `<span class="err">${escapeHtml(info)}</span><br>Record with the iPhone Camera app instead: start it before
    you tap <i>Ready</i>. The brew file keeps the time of the first water, so the video can be lined up with the curve.`;
}

function recordNow() {
  if (!cam?.on || cam.recording) return;
  try { cam.start(); } catch (err) { videoProblem("Video not recording", err); return; }
  $("camStatus").textContent = "● Recording";
  clearTimeout(videoCap);
  videoCap = setTimeout(async () => {
    if (!cam?.recording) return;
    cappedClip = cam.stop();
    $("camStatus").textContent = `Video stopped at ${MAX_VIDEO_S / 60} min to save memory. The brew keeps recording.`;
  }, MAX_VIDEO_S * 1000);
}
/** End of the brew: stop recording and switch the camera off. Resolves with the clip (or null). */
function endVideo() {
  clearTimeout(videoCap);
  const clip = cam?.recording ? cam.stop() : cappedClip;
  cappedClip = null;
  if (!clip && !cam?.on) return null;
  const done = Promise.resolve(clip).then((f) => {
    const problems = cam?.problems || [], camLog = cam?.log || [];
    cam?.close();
    // what the camera handled by itself (paused for a cue, restarted) is kept in the brew file without an alert
    if (!problems.length && camLog.length) {
      state.videoLog = [...(state.videoLog || []), `camera: ${camLog.join("; ")}`].slice(-10);
      if (state.lastId) updateHistory(state.lastId, { videoLog: state.videoLog });
    }
    if (problems.length || (!f && !state.videoLog?.length)) { setTimeout(() => videoProblem(f ? "The video may be incomplete" : "No video was recorded", { message: problems.join("; ") }), 0); }
    if (!f) return f;
    if ($("camOn").checked) {
      $("camView").classList.add("hidden");
      $("camStatus").innerHTML = `Camera off. It turns on again with <i>Start brew</i>. <button id="camPreview">Preview</button>`;
      $("camPreview").onclick = () => setCamera(true, cam?.facing);
    }
    return f;
  });
  return clip ? done : null;
}

async function setCamera(on, facing) {
  $("camPanel").classList.toggle("hidden", !on);
  if (!on) {
    clearTimeout(videoCap);
    const clip = cam?.recording ? cam.stop() : cappedClip;
    cappedClip = null;
    if (clip) { const rec = state.rec; clip.then((f) => { cam.close(); showVideo(f, rec || state.last); }); }
    else cam?.close();
    $("camStatus").textContent = ""; return;
  }
  if (!cameraSupported()) {
    $("camStatus").textContent = "This browser can't record video. Bluefy needs camera access: iPhone Settings → Bluefy → Camera.";
    return;
  }
  cam ??= new BrewCamera($("camView"), drawOverlay);
  $("camStatus").textContent = "Opening the camera…";
  try {
    await cam.open(facing);
    $("camView").classList.remove("hidden");
    $("camStatus").textContent = "Camera ready. Recording starts with Start brew.";
    if (state.rec || state.armed) recordNow();
  } catch (err) {
    if (err?.name === "NotAllowedError") $("camStatus").textContent = "Camera blocked. Allow it when asked, or in iPhone Settings → Bluefy → Camera.";
    else videoProblem("Camera not available", err);
  }
}

/** After the brew: save or share the clip, together with the brew's data file for the coach. */
function showVideo(files, rec) {
  const box = $("videoOut");
  files = Array.isArray(files) ? files : files ? [files] : [];
  if (!files.length) { box.classList.add("hidden"); return; }
  const mb = (f) => (f.size / 1e6).toFixed(1);
  const json = () => {
    const stored = loadHistory().find((b) => (b.id || b.date) === state.lastId);
    return JSON.stringify(stored || toExportJson(rec), null, 1);
  };
  const many = files.length > 1;
  box.innerHTML = `<div class="controls">${files.map((f, i) =>
      `<button data-share="${i}" class="${i ? "" : "primary"}">${many ? `Share part ${i + 1}` : "Save or share video"} (${mb(f)} MB)</button>`).join("")}
    <button id="vJson">Share brew .json</button><button id="vDl">Download${many ? " all" : ""}</button></div>
    <p class="note" style="margin:0">${many ? `The video is in ${files.length} parts, each under 20 MB, so each can be sent in a chat on its own. ` : ""}
      Send it with this brew's .json for <i>/analyze-brew</i> in Claude Code. The video is only kept until the next brew or a reload.</p>`;
  box.classList.remove("hidden");
  const save = (f) => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); };
  const share = async (list) => {
    try {
      if (navigator.canShare?.({ files: list })) return void await navigator.share({ files: list, title: list[0].name });
    } catch (err) { if (err?.name === "AbortError") return; }
    list.forEach(save);
  };
  $("vDl").onclick = () => files.forEach(save);
  $("vJson").onclick = () => saveFile(exportFileName(rec, "json"), json());
  for (const b of box.querySelectorAll("[data-share]")) b.onclick = () => share([files[Number(b.dataset.share)]]);
}

function selectOnTap(el) { const i = el.querySelector("input"); i?.addEventListener("click", () => i.select()); }

const IS_MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Share `text` as a file through the share sheet, as `type` and then as plain text. Resolves to "shared", "cancelled" or a reason it failed. */
async function shareFile(name, text, type) {
  if (!navigator.share || !navigator.canShare) return "no share sheet for files";
  let why = "files not accepted";
  for (const t of [type, "text/plain"]) {
    const file = new File([text], name, { type: t });
    let ok = false;
    try { ok = navigator.canShare({ files: [file] }); } catch { /* treat as no */ }
    if (!ok) continue;
    const t0 = performance.now();
    try { await navigator.share({ files: [file], title: name }); return "shared"; }
    catch (err) {
      // a real cancel comes after the sheet was open a while; an instant AbortError is the browser refusing
      if (err?.name === "AbortError" && performance.now() - t0 > 1500) return "cancelled";
      why = `${err?.name || "error"}${err?.message ? ": " + err.message : ""}`;
    }
  }
  return why;
}

/**
 * Save a text file. On a computer: a normal download. Phone browsers like Bluefy ignore downloads, so on a phone
 * a panel opens at once with Share file (Save to Files, or send it in a chat), Share as text and Copy, each its own tap.
 */
async function saveFile(name, text, type = "application/json") {
  if (!IS_MOBILE) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return "downloaded";
  }
  showSavePanel(name, text, type);
  return "panel";
}

function showSavePanel(name, text, type) {
  document.getElementById("savePanel")?.remove();
  const box = document.createElement("div");
  box.id = "savePanel";
  box.style.cssText = "position:fixed;inset:auto 0 0 0;z-index:50;background:var(--panel,#fff);color:var(--ink,#000);padding:16px;border-top:2px solid #888;box-shadow:0 -4px 16px rgba(0,0,0,.3);max-height:70vh;overflow:auto";
  box.innerHTML = `<p style="margin:0 0 8px"><b>${escapeHtml(name)}</b> (${Math.max(1, Math.round(text.length / 1000))} kB)<br>
    <b>Share file</b> → Save to Files, or send it to a chat. If that doesn't work, <b>Copy</b> and paste it into a chat or a note.</p>
    <div class="controls"><button class="primary" data-act="file">Share file</button><button data-act="copy">Copy</button>
      <button data-act="text">Share as text</button><button data-act="close">Close</button></div>
    <p class="note" data-act="status" style="margin:6px 0"></p>
    <textarea readonly rows="5" style="width:100%;font-size:11px"></textarea>`;
  const ta = box.querySelector("textarea"); ta.value = text;
  const status = box.querySelector('[data-act="status"]');
  box.addEventListener("click", async (e) => {
    const act = e.target.dataset?.act;
    if (act === "close") box.remove();
    if (act === "file") {
      status.textContent = "Opening the share sheet…";
      const r = await shareFile(name, text, type);
      status.textContent = r === "shared" ? "Done." : r === "cancelled" ? "Cancelled." : `This browser won't share it as a file (${r}). Use Copy instead.`;
    }
    if (act === "copy") {
      try { await navigator.clipboard.writeText(text); status.textContent = "Copied. Paste it where you need it."; }
      catch { ta.focus(); ta.setSelectionRange(0, text.length); status.textContent = "Selected: tap Copy in the menu that appears."; }
    }
    if (act === "text") {
      try { await navigator.share({ title: name, text }); status.textContent = "Done."; }
      catch (err) { status.textContent = err?.name === "AbortError" ? "Cancelled." : `Sharing as text isn't available here (${err?.name}). Use Copy.`; }
    }
  });
  document.body.appendChild(box);
  box.scrollIntoView?.({ block: "end" });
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
      : rec?.points.length ? rec.points[rec.points.length - 1].t : 0;
    $("time").textContent = fmtTime(t);
    renderPace(t);
    if (state.weigh) renderWeigh();
    if (state.practice) renderPractice();
    drawChart(rec, t);
  }
  requestAnimationFrame(render);
}

/** The water the guide can count on: holds still while someone stirs, swirls or pushes the lever. */
const calmG = () => (state.steady?.g != null && scaleLive() ? state.steady.g : waterG());
const shaking = () => !!state.rec && !!state.steady?.moving && scaleLive();
/** Water poured: the reading minus what was on the scale when the water started (normally 0), plus what a mid-brew tare hid. */
const waterG = () => (state.live.grams ?? 0) - (state.rec?.baselineG || 0) + (state.rec ? state.tare?.offset || 0 : 0);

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
  const p = pacing(state.plan, t, waterG());
  if (!p.next || state.rec.dryAt != null) {
    const r = state.rec;
    el.innerHTML = `<span class="big">${r.dryAt == null ? "Plan done" : "Bed dry"}</span><span>${waterG().toFixed(0)} g of ${Math.round(p.target)} g · ${
      r.dryAt == null ? "tap <b>Bed dry</b> when the water has drained, then lift the dripper off."
        : `dry at ${fmtTime(r.dryAt).slice(0, -2)} · lift the dripper off to finish.`}</span>${cue}`;
    return;
  }
  const d = p.diff;
  const f = Math.max(0, state.live.flowS ?? 0);
  const tr = state.targetRate;
  const rateMsg = tr && f > POUR_FLOW
    ? `<span class="rate-msg ${rateClass(f, tr)}" style="flex-basis:100%">${f.toFixed(1)} g/s · ${
      f > tr * (1 + BAND) ? "slow down" : f < tr * (1 - BAND) ? "speed up" : "steady"}</span>` : "";
  const rate = p.neededRate === null ? "" : `<span>pour ≈ <b>${p.neededRate.toFixed(1)} g/s</b> to hit ${p.next.g} g by ${fmtTime(p.next.t).slice(0, -2)}</span>`;
  const guide = guideHtml();
  // guided steps replace the "ahead/behind the clock" numbers, which contradict them during a fast bloom
  el.innerHTML = guide ? `${guide}${rateMsg}${cue}` : `<span class="big ${cls(d)}">${d >= 0 ? "+" : ""}${d.toFixed(0)} g</span>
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
  const L = 30, R = 14, T = 10, B = 24; // just room for the labels: the plot gets the rest of the width
  const tMax = Math.max(60, (plan.at(-1)?.t || 0) * 1.03, tNow + 5);
  const gMax = Math.max(50, ...plan.map((p) => p.g), ...pts.map((p) => p.g)) * 1.1;
  const X = (t) => L + (t / tMax) * (W - L - R);
  const Yg = (g) => H - B - (g / gMax) * (H - T - B);
  c.font = "11px system-ui"; c.fillStyle = col("--muted"); c.strokeStyle = col("--line"); c.lineWidth = 1;
  const step = tickStep(tMax);
  for (let s = 0; s <= tMax; s += step) {
    c.beginPath(); c.moveTo(X(s), T); c.lineTo(X(s), H - B); c.stroke();
    c.fillText(fmtTime(s).slice(0, -2), Math.min(X(s) - 12, W - 26), H - 7);
  }
  for (let g = 0; g <= gMax; g += gMax > 200 ? 50 : 25) c.fillText(`${g}`, 2, Yg(g) + 4);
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

// at most ~12 time ticks, whatever the plan says
const tickStep = (tMax) => Math.max(tMax > 150 ? 30 : 15, Math.ceil(tMax / 12 / 15) * 15);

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
  const L = 30, R = 14, T = 8, B = 22;
  const fMax = Math.ceil(Math.max(8, (target || 0) * 1.6, ...fs) * 1.1);
  const X = (t) => L + (t / tMax) * (W - L - R);
  const Y = (f) => H - B - (Math.max(0, f) / fMax) * (H - T - B);
  c.font = "11px system-ui"; c.lineWidth = 1;
  const step = tickStep(tMax);
  for (let s = 0; s <= tMax; s += step) {
    c.strokeStyle = col("--line"); c.beginPath(); c.moveTo(X(s), T); c.lineTo(X(s), H - B); c.stroke();
    c.fillStyle = col("--muted"); c.fillText(fmtTime(s).slice(0, -2), Math.min(X(s) - 12, W - 26), H - 6);
  }
  const fStep = Math.max(fMax > 12 ? 4 : 2, Math.ceil(fMax / 10));
  for (let f = 0; f <= fMax; f += fStep) c.fillText(`${f}`, 2, Y(f) + 4);
  if (target) {
    c.globalAlpha = 0.16; c.fillStyle = col("--ok");
    c.fillRect(L, Y(target * (1 + BAND)), W - L - R, Y(target * (1 - BAND)) - Y(target * (1 + BAND)));
    c.globalAlpha = 1; c.strokeStyle = col("--ok"); c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(L, Y(target)); c.lineTo(W - R, Y(target)); c.stroke(); c.setLineDash([]);
    c.fillStyle = col("--ok"); c.textAlign = "right"; c.fillText(`${target} g/s`, W - R - 2, Y(target * (1 + BAND)) - 3); c.textAlign = "left";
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
  state.ui?.status(text);
  const b = state.live.battery;
  $("status").textContent = text + (state.link && b !== null ? ` · battery ${b}%` : "");
}

let wakeLock = null, wantAwake = false;
/** Keep the phone's screen on while brewing: if it locks, the video and the guide stop. */
async function keepScreenOn(on) {
  wantAwake = on;
  try {
    if (on && "wakeLock" in navigator) { wakeLock = await navigator.wakeLock.request("screen"); $("wakeNote").classList.add("hidden"); }
    else if (on) throw new Error("no wake lock");
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {
    if (on) $("wakeNote").classList.remove("hidden");
  }
}
// iOS drops the lock when the app is hidden (a call, the share sheet): take it again on return
document.addEventListener("visibilitychange", () => { if (wantAwake && document.visibilityState === "visible") keepScreenOn(true); });

let keepAwakeTimer = null;
function onConnected(link) {
  state.link = link;
  setStatus(`Connected to ${link.name}`);
  for (const id of ["start", "tare", "reset", "smoothing", "weighBtn", "practiceStart"]) $(id).disabled = false;
  state.batteryWarned = false;
  $("connect").classList.add("hidden"); $("demo").classList.add("hidden");
  $("disconnect").classList.remove("hidden");
  state.ui?.changed();
  // firmware >= 4.0.1 resets its auto-off countdown on this; older firmware ignores unknown commands
  keepAwakeTimer = setInterval(() => send(CMD.keepAwake), 60_000);
}

function onDisconnected(msg) {
  clearInterval(keepAwakeTimer);
  const goesOn = (state.rec || state.timer && state.armed) && state.screenTl; // the full-screen guide carries on by the clock until you reconnect
  if (state.rec && !goesOn) stopBrew();
  state.link = null; if (!state.timer) state.armed = false;
  if (state.screenTl && !goesOn) { state.bypass = null; closeScreen(); keepScreenOn(false); endVideo(); }
  for (const id of ["start", "tare", "reset", "smoothing", "weighBtn", "practiceStart"]) $(id).disabled = true;
  endWeigh();
  if (state.practice) finishPractice(true);
  $("connect").classList.remove("hidden"); $("demo").classList.remove("hidden");
  $("disconnect").classList.add("hidden");
  if (!goesOn) toggleBrewButtons(false);
  setStatus(msg);
  state.ui?.changed();
}

/** The plan the guide, the chart and the pace use: the plan box, with the waits the recipe's cues imply. */
const activeRecipe = () => state.brewR || (state.recipeId ? loadRecipes().find((x) => x.id === state.recipeId) : null);
const effectivePlanText = () => {
  const r = activeRecipe();
  if (r?.steps?.length && r.plan === $("plan").value.trim()) return planFromSteps(r.steps); // pour windows, when the plan wasn't edited
  return withHolds($("plan").value, state.cues);
};

function saveSettings() {
  state.plan = parsePlan(effectivePlanText());
  state.targetRate = Number($("targetRate").value) > 0 ? Number($("targetRate").value) : null;
  const dose = Number($("dose").value);
  const last = state.plan.at(-1);
  $("ratio").value = last ? `${last.g} g${dose ? ` · 1:${(last.g / dose).toFixed(1)}` : ""}` : "";
  store.set(SETTINGS_KEY, JSON.stringify({ plan: $("plan").value, dose: $("dose").value,
    dripper: $("dripper").value || state.savedDripper || "v60", recipeId: state.recipeId || null,
    name: $("name").value, coffeeId: $("coffeeSel").value || state.savedCoffeeId || "", autostart: $("autostart").checked, cues: state.cues, speakCues: $("speakCues").checked,
    targetRate: $("targetRate").value, dripperG: $("dripperG").value, grinder: $("grinder").value || state.savedGrinder || "kultra", myDose: state.myDose || null, tones: $("tones").checked, fullGuide: $("fullGuide").checked }));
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
      if (s.dripperG) $("dripperG").value = s.dripperG;
      state.savedCoffeeId = s.coffeeId || "";
      state.savedDripper = s.dripper || "v60";
      state.savedGrinder = s.grinder || "kultra";
      state.myDose = Number(s.myDose) || Number(s.dose) || null;
      state.recipeId = s.recipeId || null;
      $("speakCues").checked = s.speakCues !== false;
      $("tones").checked = s.tones !== false;
      $("fullGuide").checked = s.fullGuide !== false;
    }
  } catch { /* defaults */ }
  saveSettings();
}

// ------------------------------------------------------------------ spoken cues
const CUE_LEAD_S = 2; // say each cue slightly early, so you're ready when the stage starts
function primeSpeech() {
  // iOS only lets a page speak after a tap: say something (silently) once, inside the Start tap.
  // An empty utterance doesn't always count, so it is a real word at volume 0.
  state.cueIdx = 0; state.cueShown = null; state.speechLog = [];
  if (!$("speakCues").checked || !("speechSynthesis" in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance("ready"); u.volume = 0;
    speechSynthesis.speak(u);
  } catch (err) { logSpeech("prime", `${err.name}: ${err.message}`); }
}
/** What happened to each spoken cue, kept in the brew file: says whether iPhone spoke it, failed, or ignored it. */
function logSpeech(say, what) {
  const t = state.rec ? Math.round((performance.now() - state.rec.t0) / 100) / 10 : null;
  state.speechLog = [...(state.speechLog || []), `${t ?? "-"} s "${say}": ${what}`].slice(-30);
  if (state.rec) state.rec.speechLog = state.speechLog;
}
function sayCue(text) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = navigator.language || "en-US"; u.rate = 1.05; u.volume = 1;
  // iPhone pauses the camera while it speaks; restarting the camera cuts the voice off. Let it pause, then resume.
  const t0 = performance.now();
  cam?.yieldToSpeech(Math.min(9000, 1500 + text.length * 90));
  u.onstart = () => logSpeech(text, "started");
  u.onend = () => { logSpeech(text, `finished in ${((performance.now() - t0) / 1000).toFixed(1)} s`); cam?.resume(); };
  u.onerror = (e) => { logSpeech(text, `error ${e.error || ""}`); cam?.resume(); };
  setTimeout(() => { if (!u.started) logSpeech(text, "not started after 3 s (muted or blocked by iPhone?)"); }, 3000);
  u.addEventListener("start", () => { u.started = true; });
  speechSynthesis.speak(u);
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
      // Safari drops an utterance spoken right after cancel(): only cancel when something is still being said,
      // and speak a moment later
      try {
        if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(() => sayCue(c.say), 120); }
        else sayCue(c.say);
      } catch (err) { logSpeech(c.say, `${err.name}: ${err.message}`); }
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
const PROFILE_MAX = 2000;
/** A link ending in #profile=<base64url text>: ask, then replace the brewer profile. Works on load and when pasted into an open app. */
function handleProfileLink() {
  const m = location.hash.match(/^#profile=([A-Za-z0-9_-]+)/);
  if (m) {
    try {
      const b = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
      const text = new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
      if (text.length > PROFILE_MAX) setStatus(`That profile link is too long (over ${PROFILE_MAX} characters). Not saved.`);
      else if (confirm(`Replace your brewer profile with the one in this link?\n\n${text.slice(0, 400)}${text.length > 400 ? "…" : ""}`)) {
        store.set(PROFILE_KEY, text.trim());
        setStatus("Brewer profile saved on this phone.");
      } else setStatus("Profile link ignored.");
    } catch { setStatus("That profile link didn't work."); }
    history.replaceState(null, "", location.pathname + location.search);
  }
  if (m && $("profile")) $("profile").value = store.get(PROFILE_KEY) || "";
}

function initCoach() {
  handleProfileLink();
  window.addEventListener("hashchange", handleProfileLink);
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
  $("saveTaste").onclick = () => {
    const st = $("coachStatus"); st.classList.remove("err");
    clearTimeout(tasteTimer); tasteTimer = null;
    if (!saveTaste()) { st.textContent = "This brew isn't in the history any more."; st.classList.add("err"); return; }
    st.textContent = "Tasting saved.";
  };
  buildTastingForm();
  $("tasteArea").addEventListener("click", (e) => { if (e.target.closest("#rating button, #sensory button, #tags button")) tasteTouched(); });
  for (const ev of ["input", "change"]) $("tasteArea").addEventListener(ev, tasteTouched);
  window.addEventListener("pagehide", flushTaste);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushTaste(); });
  for (const id of ["tCoffee", "tGrind", "tTemp"]) $(id).addEventListener("input", renderChanges);
  $("tCoffeeSel").addEventListener("change", renderChanges);
  renderCueList();
}

// ------------------------------------------------------------------ tasting form
function buildTastingForm() {
  $("sensory").innerHTML = SENSORY.map((sc) => `<div class="scale" data-step="${sc.key}"><span class="name">${sc.label}</span>
    <div class="seg" data-key="${sc.key}">${sc.values.map((v, i) =>
      `<button type="button" data-v="${v}" aria-pressed="false">${sc.words[i]}</button>`).join("")}</div></div>`).join("");
  $("sensory").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const key = b.parentElement.dataset.key, v = Number(b.dataset.v);
    if (state.sensory[key] === v) delete state.sensory[key]; else state.sensory[key] = v; // tap again to clear
    paintTasting();
  };
  // a beginner's flavour wheel: the broad group is an answer in itself; specific flavours sit inside it
  $("tags").innerHTML = FLAVOUR_GROUPS.map((g) => `<div class="tag-group"><button type="button" class="group" data-tag="${g.group.toLowerCase()}" aria-pressed="false">${g.group}</button>
    <div class="tags">${g.tags.map((t) => `<button type="button" data-tag="${t}" aria-pressed="false">${t}</button>`).join("")}</div></div>`).join("");
  $("tags").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const t = b.dataset.tag;
    if (state.tags.has(t)) state.tags.delete(t); else state.tags.add(t);
    paintTasting();
  };
}

function paintTasting() {
  for (const seg of $("sensory").querySelectorAll(".seg")) {
    for (const b of seg.children) b.setAttribute("aria-pressed", String(state.sensory[seg.dataset.key] === Number(b.dataset.v)));
  }
  for (const b of $("tags").querySelectorAll("button")) b.setAttribute("aria-pressed", String(state.tags.has(b.dataset.tag)));
}

function readTaste() {
  const pick = usingLibrary() ? loadCoffees().find((c) => c.id === $("tCoffeeSel").value) : null;
  return { rating: state.rating, notes: $("tasteNotes").value.trim(),
    coffee: usingLibrary() ? (pick ? coffeeTitle(pick) : "") : $("tCoffee").value.trim(), coffeeId: pick?.id || null,
    grind: $("tGrind").value.trim(), waterC: Number($("tTemp").value) || null, changed: $("tChanged").value.trim(),
    sensory: { ...state.sensory }, tags: [...state.tags], drinkG: Number($("tDrink").value) > 0 ? Number($("tDrink").value) : null };
}

/** Store the tasting with the brew (and recompute the summary if the drink weight was typed in). */
function saveTaste() {
  const entry = loadHistory().find((b) => (b.id || b.date) === state.lastId);
  if (!entry) return null;
  const taste = readTaste();
  const patch = { taste };
  if (usingLibrary()) patch.coffeeId = taste.coffeeId; // picking another coffee here relinks the brew
  if (taste.drinkG !== (entry.summary?.drinkG ?? null)) patch.summary = resummarise({ ...entry, taste });
  const b = updateHistory(state.lastId, patch);
  if (state.exp && !state.exp.done) { state.expValue = nextValue(state.exp, loadHistory()); renderExperiment(); }
  return b;
}

// Answers save by themselves: a moment after each tap, and before anything clears the form.
let tasteTimer = null;
function tasteTouched() {
  clearTimeout(tasteTimer);
  tasteTimer = setTimeout(flushTaste, 800);
}
function flushTaste() {
  if (!tasteTimer) return;
  clearTimeout(tasteTimer); tasteTimer = null;
  const t = readTaste();
  const had = loadHistory().find((b) => (b.id || b.date) === state.lastId)?.taste;
  if (!had && !t.rating && !t.notes && !t.changed && !t.tags.length && !Object.keys(t.sensory).length) return; // nothing answered yet
  if (saveTaste()) { $("coachStatus").classList.remove("err"); $("coachStatus").textContent = "Saved."; }
}

/** The brew being tasted, as it would be stored, for comparing with earlier brews. */
function currentForDiff(entry) {
  return state.ui ? entry : { ...entry, taste: readTaste() }; // the new app stores each answer as you tap
}

function previousBrew(entry, sameExperiment) {
  const h = loadHistory().filter((b) => b.id !== entry.id && b.date < entry.date && !b.guest && !b.creative);
  return sameExperiment && entry.experiment
    ? h.find((b) => b.experiment?.id === entry.experiment.id)
    : h.find((b) => b.taste);
}

/** "What changed since the last brew", with a warning when more than one thing moved. */
function brewChanges(entry) {
  const cur = currentForDiff(entry);
  const changes = diffBrews(previousBrew(entry, false), cur).filter((c) => c.key !== "coffee");
  const exp = entry.experiment && state.exp?.id === entry.experiment.id ? state.exp : null;
  const expWarn = exp ? experimentWarnings(exp, previousBrew(entry, true), cur) : [];
  return { changes, expWarn, exp };
}

function renderChanges() {
  const el = $("changes");
  const entry = loadHistory().find((b) => (b.id || b.date) === state.lastId);
  if (!entry) { el.classList.add("hidden"); return; }
  const { changes, expWarn, exp } = brewChanges(entry);
  let html = "";
  if (exp) html += `<div class="note">Experiment brew: ${escapeHtml(VARIABLES[exp.variable]?.label || exp.variable)} = <b>${escapeHtml(entry.experiment.value)}</b></div>`;
  if (expWarn.length) html += `<div class="warnbox"><b>Not a clean comparison.</b> In this experiment only ${escapeHtml((VARIABLES[exp.variable]?.label || "").toLowerCase())} should change, but ${escapeHtml(describeChanges(expWarn))} changed too.</div>`;
  else if (!exp && changes.length > 1) html += `<div class="warnbox"><b>${changes.length} things changed since your last brew</b> (${escapeHtml(describeChanges(changes))}). If the cup changed, you can't tell which one did it: change one thing at a time.</div>`;
  else if (!exp && changes.length === 1) html += `<div class="note">Changed since last brew: ${escapeHtml(describeChanges(changes))}</div>`;
  el.innerHTML = html;
  el.classList.toggle("hidden", !html);
}

// ------------------------------------------------------------------ dial-in experiments
function loadExperiment() {
  try { state.exp = JSON.parse(store.get(EXP_KEY)) || null; } catch { state.exp = null; }
  if (state.exp && !state.exp.done) state.expValue = state.exp.selected ?? nextValue(state.exp, loadHistory());
}
function saveExperiment() {
  if (state.exp) state.exp.selected = state.expValue;
  if (state.exp) store.set(EXP_KEY, JSON.stringify(state.exp)); else store.del(EXP_KEY);
}

/** Put the chosen value into the recipe where the app controls it (dose, target rate). */
function applyExpValue() {
  const exp = state.exp, v = state.expValue;
  if (!exp || exp.done || v == null) return;
  if (exp.variable === "dose" && Number(v) > 0) $("dose").value = Number(v);
  if (exp.variable === "pourRate" && Number(v) > 0) $("targetRate").value = Number(v);
  saveSettings();
}

function expHint(exp, v) {
  const e = escapeHtml(v);
  return {
    grind: `Set the grinder to <b>${e}</b>.`, waterC: `Set the kettle to <b>${e} °C</b>.`,
    dose: `Dose set to <b>${e} g</b>.`, pourRate: `Target pour rate set to <b>${e} g/s</b>.`,
    bloom: `Pour <b>${e} g</b> in the bloom (change the plan's first checkpoint to match).`, other: `This brew: <b>${e}</b>.`,
  }[exp.variable] || "";
}

function renderExperiment() {
  const body = $("expBody"), exp = state.exp, e = escapeHtml;
  if (!exp) {
    $("expBadge").textContent = "";
    body.innerHTML = `<p class="note" style="margin:0">Find the best setting the way competitors do: keep the recipe fixed, change <b>one</b> thing
      in small steps over 3–4 brews, rate each cup, and compare. Brews of the same coffee on the same day or two compare best.</p>
      <div class="grid4">
        <label>What to change <select id="expVar">${Object.entries(VARIABLES).map(([k, v]) => `<option value="${k}">${v.label}${v.unit ? ` (${v.unit})` : ""}</option>`).join("")}</select></label>
        <label>Values to try <input type="text" id="expValues" placeholder="${VARIABLES.grind.example}"></label>
        ${usingLibrary() ? `<label>Coffee <select id="expCoffee">${coffeeOptions($("coffeeSel").value, false)}</select></label>`
          : `<label>Coffee <input type="text" id="expCoffee" value="${e($("name").value.trim())}" placeholder="Ethiopia Guji"></label>`}
      </div>
      <p class="note" style="margin:0">Grind steps of 3–5 clicks (0.3–0.5 on the K-Ultra) or 2 °C are big enough to taste and small enough to learn from.</p>
      <div class="controls"><button id="expStart" class="primary">Start experiment</button><span class="status" id="expMsg"></span></div>`;
    $("expVar").onchange = () => { $("expValues").placeholder = VARIABLES[$("expVar").value].example; };
    $("expStart").onclick = () => {
      const values = parseValues($("expValues").value);
      if (values.length < 2) { $("expMsg").textContent = "Enter at least two values, separated by commas."; return; }
      const pick = usingLibrary() ? loadCoffees().find((c) => c.id === $("expCoffee").value) : null;
      state.exp = { id: new Date().toISOString(), variable: $("expVar").value, values, startedAt: new Date().toISOString(), done: false,
        coffee: pick ? coffeeTitle(pick) : $("expCoffee").value.trim(), coffeeId: pick?.id || null };
      state.expValue = values[0];
      if (pick) { renderCoffeeSelect(pick.id); $("coffeeSel").onchange(); } // an experiment is about one coffee: brew that one
      else if (state.exp.coffee && !$("name").value.trim()) $("name").value = state.exp.coffee;
      saveExperiment(); applyExpValue(); renderExperiment();
    };
    return;
  }
  const v = VARIABLES[exp.variable] || VARIABLES.other;
  const h = loadHistory();
  const rows = experimentRows(exp, h);
  const brewed = rows.filter((r) => r.brews).length;
  const rated = rows.filter((r) => r.rating != null);
  const best = rated.length >= 2 ? rated.reduce((a, b) => (b.rating > a.rating ? b : a)) : null;
  $("expBadge").textContent = exp.done ? "· finished" : `· ${v.label.toLowerCase()} ${brewed}/${exp.values.length} brewed`;
  const fmt = (x, d = 1) => (x == null ? "–" : Number(x).toFixed(d));
  const sw = (key, x) => { if (x == null) return "–"; const sc = SENSORY.find((q) => q.key === key); const i = sc.values.indexOf(Math.round(x)); return i >= 0 ? sc.words[i] : fmt(x); };
  body.innerHTML = `<div class="exp-head">${e(v.label)}${v.unit ? ` (${v.unit})` : ""}: ${exp.values.map(e).join(" · ")}${exp.coffee ? ` <span class="note">· ${e(exp.coffee)}</span>` : ""}</div>
    ${exp.done ? "" : `<div class="scale"><span class="name">Next brew uses</span><div class="seg" id="expVals">${exp.values.map((x) =>
      `<button type="button" aria-pressed="${x === state.expValue}">${e(x)}</button>`).join("")}</div></div>
      <div class="note">${expHint(exp, state.expValue)} Keep everything else the same as the last brew.</div>`}
    <div style="overflow-x:auto"><table class="exp-table"><thead><tr><th>${e(v.label)}</th><th>Brews</th><th>Rating</th><th>Sweet</th><th>Strength</th><th>Balance</th><th>Drawdown</th></tr></thead><tbody>${
      rows.map((r) => `<tr class="${best && r === best ? "best" : ""}"><td>${e(r.value)}</td><td>${r.brews}</td><td>${fmt(r.rating)}</td>
        <td>${fmt(r.sweetness)}</td><td>${sw("strength", r.strength)}</td><td>${sw("balance", r.balance)}</td><td>${r.drawdownS == null ? "–" : `${Math.round(r.drawdownS)} s`}</td></tr>`).join("")}</tbody></table></div>
    ${best ? `<p style="margin:0">Best so far: <b>${e(best.value)}</b> (rated ${fmt(best.rating)}).${rated.length < exp.values.length ? "" : " Repeat the best and the runner-up once more before you settle on it: one brew each can be luck."}</p>` : ""}
    <div class="controls">${exp.done ? `<button id="expNew" class="primary">New experiment</button>`
      : `<button id="expDone">Finish experiment</button>`}<button id="expDiscard">Discard</button></div>`;
  $("expVals")?.addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    state.expValue = b.textContent; saveExperiment(); applyExpValue(); renderExperiment();
  });
  if ($("expDone")) $("expDone").onclick = () => { exp.done = true; saveExperiment(); renderExperiment(); };
  if ($("expNew")) $("expNew").onclick = () => { state.exp = null; state.expValue = null; saveExperiment(); renderExperiment(); };
  $("expDiscard").onclick = () => { if (confirm("Forget this experiment? The brews stay in your history.")) { state.exp = null; state.expValue = null; saveExperiment(); renderExperiment(); } };
}

/** What the coach needs to know about a running experiment. */
function experimentForCoach(entry) {
  const exp = state.exp;
  if (!exp || !entry.experiment || entry.experiment.id !== exp.id) return null;
  const rows = experimentRows(exp, loadHistory());
  return { variable: VARIABLES[exp.variable]?.label || exp.variable, values: exp.values, thisBrew: entry.experiment.value,
    allValuesBrewed: rows.every((r) => r.brews > 0), finished: !!exp.done, nextValue: exp.done ? null : nextValue(exp, loadHistory()), results: rows };
}

function resetTaste() {
  state.rating = null;
  state.sensory = {}; state.tags = new Set(); paintTasting();
  for (const x of $("rating").children) x.setAttribute("aria-pressed", "false");
  $("tasteNotes").value = ""; $("tChanged").value = "";
  const cur = loadHistory().find((b) => (b.id || b.date) === state.lastId);
  $("tDrink").value = cur?.summary?.drinkG ?? "";
  $("coachOut").classList.add("hidden"); $("coachOut").innerHTML = ""; $("coachStatus").textContent = "";
  // carry over what usually stays the same, preferring the recipe the coach last suggested
  const prev = loadHistory().find((b) => b.id !== state.lastId && b.taste);
  const next = prev?.coaching?.nextRecipe;
  const bean = cur?.coffeeId && loadCoffees().find((c) => c.id === cur.coffeeId);
  $("tCoffee").value = (bean && coffeeTitle(bean)) || $("name").value.trim() || prev?.taste?.coffee || "";
  renderTasteCoffee(cur?.coffeeId || "");
  stopGuide();
  // a recipe brew: the grind you last used for that recipe, else the recipe's setting for your grinder
  const rec = cur?.recipeId && loadRecipes().find((r) => r.id === cur.recipeId);
  const sameRecipe = rec && loadHistory().find((b) => b.id !== state.lastId && b.recipeId === rec.id && b.taste?.grind);
  const g = rec && grinderFor(rec, bean);
  $("tGrind").value = [sameRecipe?.taste.grind, g?.setting, rec?.grind, next?.grind, prev?.taste?.grind].map(grindValue).find(Boolean) || "";
  $("tTemp").value = next?.waterC || prev?.taste?.waterC || "";
  // an experiment brew: the value under test goes straight into the form
  const x = cur?.experiment;
  if (x?.variable === "grind") $("tGrind").value = x.value;
  if (x?.variable === "waterC" && Number(x.value)) $("tTemp").value = Number(x.value);
  renderChanges();
}

/** A grinder setting from whatever was stored: "7.2" stays, "K-Ultra 7.2" gives "7.2", a sentence gives "". */
function grindValue(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (/^\d{1,3}([.,]\d{1,2})?$/.test(s)) return s.replace(",", ".");
  const nums = s.match(/\d{1,3}(?:[.,]\d{1,2})?/g);
  return s.length <= 20 && nums?.length === 1 ? nums[0].replace(",", ".") : "";
}

/** Ask the coach about one stored, tasted brew. */
function coachEntry(entry, { changes, expWarn }, signal) {
  const taste = entry.taste;
  const history = loadHistory().filter((b) => b.id !== entry.id && !b.guest && !b.creative && (b.taste || b.coaching)).slice(0, 6).map(historyEntry);
  const brew = { ...taste, sensory: sensoryWords(taste.sensory), dose: entry.dose, scale: entry.summary,
    changesSinceLastBrew: describeChanges(changes || []) || "nothing recorded",
    ...(expWarn?.length ? { experimentNotClean: describeChanges(expWarn) } : {}),
    experiment: experimentForCoach(entry),
    coffee: coffeeForCoach(loadCoffees().find((c) => c.id === entry.coffeeId)),
    dripper: dripperName(entry.dripper || "v60"),
    recipe: loadRecipes().find((r) => r.id === entry.recipeId)?.name || entry.setup?.recipeName || null,
    ...(entry.guest ? { guestBrew: { note: "someone else's coffee or kitchen, not the brewer's usual gear", ...entry.guest } } : {}),
    ...(entry.creative ? { mixedDrink: { ...entry.creative, note: "The brew is a strong base, mixed as listed before it was tasted: the rating and taste are for the finished drink. Short water and high strength are intended. The one change may be to the mixing instead of the brew." } } : {}),
    ...(entry.early != null ? { stoppedEarlyAtS: entry.early } : {}),
    ...(entry.timer ? { note: "Timer only: the weight wasn't measured." } : {}) };
  return coachBrew({ apiKey: store.get(KEY_KEY), profile: store.get(PROFILE_KEY), history, brew, signal });
}

async function runCoach() {
  const apiKey = store.get(KEY_KEY);
  const st = $("coachStatus");
  st.classList.remove("err");
  if (!apiKey) { st.textContent = "Add your Claude API key in Coach settings first."; st.classList.add("err"); $("coachSettings").open = true; $("coachSettings").scrollIntoView(); return; }
  if (!state.rating) { st.textContent = "Rate the cup first."; st.classList.add("err"); return; }
  const { changes, expWarn } = (() => { const e0 = loadHistory().find((b) => (b.id || b.date) === state.lastId); return e0 ? brewChanges(e0) : {}; })();
  clearTimeout(tasteTimer); tasteTimer = null;
  const entry = saveTaste();
  if (!entry) { st.textContent = "This brew isn't in the history any more."; st.classList.add("err"); return; }
  coachCtl = new AbortController();
  $("coachBtn").disabled = true; $("coachStop").classList.remove("hidden");
  st.textContent = "Coaching… this usually takes under a minute.";
  try {
    const c = await coachEntry(entry, { changes, expWarn }, coachCtl.signal);
    updateHistory(state.lastId, { coaching: c });
    st.textContent = "";
    renderCoaching(c, false);
  } catch (e) {
    st.textContent = e.message; st.classList.add("err");
  } finally {
    $("coachBtn").disabled = false; $("coachStop").classList.add("hidden");
  }
}

/** Open a brew from the history: its curve, per-pour table, tasting form (filled in if tasted) and coaching. */
function openBrew(b) {
  if (state.rec) return;
  flushTaste();
  $("videoOut").classList.add("hidden");
  const rec = {
    startedAt: b.date, points: (b.points || []).map((p) => ({ t: p.time, g: p.weight, flow: p.flowRate ?? 0, ms: p.scaleMs ?? null })),
    events: b.autoEvents || [], name: b.name || "", dose: b.dose ?? null, planText: b.plan || "", scale: b.scale || "",
    targetRate: b.targetRate ?? null, dryAt: b.dryAt ?? null, dripperG: b.dripperG ?? null,
    coffeeId: b.coffeeId ?? null, experiment: b.experiment ?? null,
  };
  if (rec.points.length < 5) { setStatus("This older brew kept its summary, tasting and coaching, not its curve."); return; }
  state.last = rec;
  state.lastId = b.id || b.date;
  state.dirty = true;
  showResult(rec);
  resetTaste();
  if (b.taste) fillTaste(b.taste);
  if (b.coaching) renderCoaching(b.coaching, true);
  $("resultTitle").textContent = `Brew from ${new Date(b.date).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
  $("result").scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Put a stored tasting back into the form. */
function fillTaste(t) {
  state.rating = t.rating ?? null;
  for (const x of $("rating").children) x.setAttribute("aria-pressed", String(Number(x.textContent) === state.rating));
  state.sensory = { ...(t.sensory || {}) };
  state.tags = new Set(t.tags || []);
  paintTasting();
  $("tasteNotes").value = t.notes || "";
  $("tChanged").value = t.changed || "";
  if (t.coffee) $("tCoffee").value = t.coffee;
  if (t.coffeeId) renderTasteCoffee(t.coffeeId);
  if (t.grind) $("tGrind").value = t.grind;
  if (t.waterC) $("tTemp").value = t.waterC;
  if (t.drinkG) $("tDrink").value = t.drinkG;
  renderChanges();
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
    ${c.tastingTip ? `<div><h3>🎓 Tasting tip</h3><p style="margin:0">${e(c.tastingTip)}</p></div>` : ""}
    ${c.filmNext ? `<p class="note">Film next time: ${e(c.filmNext)}</p>` : ""}
    <div class="controls"><button id="useRecipe" class="primary">Use this recipe for my next brew</button>
      <button id="saveCoachRecipe">Save to My recipes</button>
      <span class="status" id="useStatus"></span></div>
  </div>`;
  out.classList.remove("hidden");
  $("useRecipe").onclick = () => {
    let r;
    try { r = recipeFromCoaching(c, { dripper: $("dripper").value }); }
    catch (err) { $("useStatus").textContent = `Not loaded: ${err.message}`; return; }
    $("plan").value = r.plan;
    if (r.doseG) $("dose").value = r.doseG;
    if (r.pourRateGs) $("targetRate").value = r.pourRateGs;
    state.cues = [...r.cues].sort((a, b) => parseTime(a.at) - parseTime(b.at));
    state.recipeId = null;
    saveSettings(); renderRecipeLoaded();
    $("useStatus").textContent = `Plan${state.cues.length ? " and cues" : ""} loaded${nr.grind ? `. Set the grinder to ${nr.grind}` : ""}${nr.waterC ? ` and the kettle to ${nr.waterC} °C` : ""}.`;
  };
  $("saveCoachRecipe").onclick = () => {
    const entry = loadHistory().find((b) => (b.id || b.date) === state.lastId);
    try {
      const r = recipeFromCoaching(c, { dripper: entry?.dripper || $("dripper").value, coffeeName: entry?.taste?.coffee || "" });
      if (entry?.coffeeId) r.coffeeId = entry.coffeeId;
      const n = addRecipes([r]);
      $("useStatus").textContent = n ? `Saved to My recipes as “${r.name}”.` : "Already in My recipes.";
    } catch (err) { $("useStatus").textContent = err.message; }
  };
  if (past) $("coachStatus").textContent = "";
}

// ------------------------------------------------------------------ recipe library
function loadRecipes() {
  try { return (JSON.parse(store.get(RECIPES_KEY)) || []).filter((r) => r && r.plan); } catch { return []; }
}
function saveRecipes(list) { return store.set(RECIPES_KEY, JSON.stringify(list)); }

const sameRecipe = (a, b) => a.name === b.name && a.dripper === b.dripper && a.plan === b.plan && a.doseG === b.doseG;

/** Add recipes, skipping exact duplicates. Returns how many were new. */
function addRecipes(rs) {
  const list = loadRecipes();
  let added = 0;
  for (const r of rs) if (!list.some((x) => sameRecipe(x, r))) { list.unshift(r); added++; }
  saveRecipes(list);
  renderRecipes();
  return added;
}

/** Load a recipe into the brew settings. */
function useRecipe(r) {
  $("plan").value = r.plan;
  if (r.doseG) $("dose").value = r.doseG;
  $("targetRate").value = r.pourRateGs || "";
  $("dripper").value = r.dripper;
  state.cues = [...(r.cues || [])].sort((a, b) => parseTime(a.at) - parseTime(b.at));
  state.recipeId = r.id;
  saveSettings();
  renderRecipeLoaded();
  renderRecipes();
}

/**
 * Once there are saved recipes, the plan is chosen from them (grouped by dripper) instead of typed.
 * The default plan stays available, and a plan the coach just loaded shows as "current, not saved".
 */
function renderRecipeSelect() {
  const list = loadRecipes(), lib = list.length > 0, e = escapeHtml;
  $("recipeSelWrap").classList.toggle("hidden", !lib);
  $("plan").readOnly = lib;
  $("planLocked").classList.toggle("hidden", !lib);
  if (!lib) return;
  const plan = $("plan").value.trim();
  const cur = list.find((r) => r.id === state.recipeId);
  const selected = cur ? cur.id : plan === DEFAULT_PLAN ? "__default" : "__current";
  $("recipeSel").innerHTML = (selected === "__current" ? `<option value="__current" selected>Current plan (not saved): ${e(plan)}</option>` : "")
    + `<option value="__default"${selected === "__default" ? " selected" : ""}>Default plan (${e(DEFAULT_PLAN)})</option>`
    + byDripper(list).map((g) => `<optgroup label="${e(g.name)}">${g.recipes.map((r) =>
      `<option value="${e(r.id)}"${r.id === selected ? " selected" : ""}>${e(r.name)}</option>`).join("")}</optgroup>`).join("");
}

/** The dose this brewer usually uses: the last one weighed or typed (20 g until known). */
const myDose = () => Number(state.myDose) || 20;

function scaleAndUse(r, dose) {
  let out;
  try { out = scaleRecipe(r, dose); } catch (err) { $("recipeStatus").textContent = err.message; return; }
  let rec;
  try { rec = normalizeRecipe(out.recipe); } catch (err) { $("recipeStatus").textContent = err.message; return; }
  const list = loadRecipes();
  const same = list.find((x) => sameRecipe(x, rec));
  if (!same) { list.unshift(rec); saveRecipes(list); }
  useRecipe(same || rec);
  const msg = `Saved and loaded “${rec.name}”. ${loadedMsg(same || rec).replace(/^Loaded “[^”]*”\.\s*/, "")}`;
  $("recipeStatus").textContent = [msg, ...out.warnings].join(" ");
  $("recipeLoaded").insertAdjacentHTML("beforeend", out.warnings.length ? `<br><span class="err">${escapeHtml(out.warnings.join(" "))}</span>` : "");
}

// ------------------------------------------------------------------ guided pouring and tones
const beeper = new Beeper();
/** iOS only plays sound after a tap: unlock the tones inside the Start (or Test tones) tap. */
function primeAudio() { try { beeper.unlock(); } catch { /* no sound */ } }
const SOUNDS = Object.fromEntries(["tick", "go", "stop", "fast", "slow", "valve"].map((n) => [n, () => beeper.play(n)]));
function guideStep(t) {
  if (state.sg) {
    if (state.rec?.dryAt != null) return;
    const live = scaleLive(), flow = shaking() ? 0 : Math.max(0, state.live.flowS ?? 0), o = state.sg.update(t, calmG(), live ? flow : 0, live, live ? state.steady?.calmedFrom : null), x = o.item;
    state.sgNow = o;
    if (live && o.phase === "action" && x.kind === "water" && !x.checked) { x.checked = true; x.toC = cooledTo(state.sg.tl, state.kp, x, calmG()); }
    if ($("tones").checked) {
      for (const ev of o.ev) SOUNDS[ev]?.();
      if (o.phase === "pour" && live) { const p = paceTone(t, flow, x.rate || state.targetRate, state.paceMem); if (p) SOUNDS[p](); }
    }
  }
  if (!state.guide || state.rec?.dryAt != null) return;
  const r = state.guide.update(t, calmG());
  state.guideNow = r; state.guideT = t;
  if (state.sg || !$("tones").checked) return; // the full-screen guide has its own tones
  for (const ev of r.events) SOUNDS[ev]?.();
  if (r.phase === "pour") { const p = paceTone(t, shaking() ? 0 : state.live.flowS, state.targetRate, state.paceMem); if (p) SOUNDS[p](); }
}
function guideHtml() {
  const r = state.guideNow, t = state.guideT ?? 0;
  if (!r || r.phase === "done") return "";
  const s = r.step, n = state.guide.steps.length, mm = (x) => fmtTime(x).slice(0, -2);
  const win = (state.rec?.steps || []).find((w) => Math.abs(w.toG - s.to) < 0.5); // the recipe's pour window, if it has one
  const where = win?.where ? `<span class="note" style="flex-basis:100%">${escapeHtml(win.where)}</span>` : "";
  const shift = (state.rec?.baselineG || 0) - (state.tare?.offset || 0); // what the scale's own display is off by
  const base = Math.abs(shift) >= 1 ? ` · the scale reads ${Math.round(s.to + shift)} g then` : "";
  if (r.phase === "pour") {
    const span = s.endBy - s.startAt;
    const shouldBe = span > 0 ? s.from + (s.to - s.from) * Math.min(1, Math.max(0, (t - s.startAt) / span)) : s.to;
    const rate = win?.rateGs || state.targetRate;
    return `<div class="step"><span class="huge">${s.i === 0 ? "BLOOM" : "POUR"} to ${Math.round(s.to)} g</span>
      <span class="togo">${Math.ceil(r.toGo)} g to go</span>
      <span class="note" style="flex-basis:100%">finish by ${mm(s.endBy)} · should read ${Math.round(shouldBe)} g now${rate ? ` · ${rate} g/s` : ""} · step ${s.i + 1} of ${n}${base}</span>${where}</div>`;
  }
  if (r.flowing) return `<div class="step"><span class="huge bad">STOP</span><span class="togo">${Math.round(r.over)} g over</span>
    <span class="note" style="flex-basis:100%">That's fine: the next pour, at ${mm(s.startAt)}, will be smaller. Still to ${Math.round(s.to)} g.</span></div>`;
  const over = r.over >= 5 ? `<span class="note" style="flex-basis:100%">${Math.round(r.over)} g over: the next pour is ${Math.max(0, Math.round(r.toGo))} g instead of ${Math.round(s.to - s.from)} g.</span>` : "";
  return `<div class="step"><span class="huge">Wait</span><span class="togo">${mm(r.nextIn)}</span>
    <span class="note" style="flex-basis:100%">pour ${s.i + 1} of ${n} at ${mm(s.startAt)}: to ${Math.round(s.to)} g, finish by ${mm(s.endBy)}${base}</span>${over}${where}</div>`;
}

// ------------------------------------------------------------------ pour practice (water only)
const loadPractice = () => loadJson(PRACTICE_KEY, []);

function startPractice() {
  if (!state.link || state.rec || state.armed) return;
  endWeigh(); primeAudio();
  send(CMD.tare);
  const drill = $("drill").value, now = performance.now();
  state.practice = { drill, rate: Number($("drillRate").value), points: [], fired: new Set(), paceMem: {},
    sd: drill === "stop" ? new StopDrill() : null,
    // the pulse drill runs on a beat: 3-2-1 after the tare, then pulse 1; the others start on first water
    t0: drill === "pulse" ? now + 4000 : null, since: now };
  $("practiceStart").classList.add("hidden"); $("practiceStop").classList.remove("hidden");
  $("practiceLive").classList.remove("hidden"); $("practiceResult").innerHTML = "";
  state.dirty = true;
}

function practiceTick(g) {
  const P = state.practice, now = performance.now();
  if (now - P.since < 700) return; // the tare is still settling
  if (P.t0 == null) { if (g >= 1) P.t0 = now; else return; }
  const t = (now - P.t0) / 1000 * (state.link?.speed || 1);
  const tones = $("tones").checked, fire = (key, ev) => { if (!P.fired.has(key)) { P.fired.add(key); if (tones) SOUNDS[ev](); } };
  if (t >= 0) P.points.push({ t, g });
  P.t = t;
  if (P.drill === "steady") {
    const r = paceTone(t, state.live.flowS, P.rate, P.paceMem);
    if (r && tones) SOUNDS[r]();
    if (t >= DRILLS.steady.durationS) finishPractice();
  } else if (P.drill === "stop") {
    P.stopState = P.sd.update(t, g);
    if (P.stopState.done || t > 150) finishPractice();
  } else {
    const d = DRILLS.pulse;
    for (let k = 0; k < d.count; k++) {
      const at = k * d.everyS;
      for (const n of [3, 2, 1]) if (t >= at - n && t < at - n + 1) fire(`${k}:${n}`, "tick");
      if (t >= at && t < at + 1) fire(`${k}:go`, "go");
    }
    if (t >= d.count * d.everyS) finishPractice();
  }
}

function renderPractice() {
  const P = state.practice, el = $("practiceLive"), g = state.live.grams ?? 0, f = Math.max(0, state.live.flowS ?? 0);
  if (P.t0 == null) { el.innerHTML = `<span class="big">Ready</span><span>Start pouring when you like: the drill starts with the first water.</span>`; return; }
  const t = P.t ?? 0;
  if (P.drill === "steady") {
    const cl = f > POUR_FLOW ? rateClass(f, P.rate) : "";
    el.innerHTML = `<div class="step"><span class="huge ${cl}">${f.toFixed(1)} g/s</span><span class="togo">target ${P.rate}</span>
      <span class="note">${Math.max(0, DRILLS.steady.durationS - t).toFixed(0)} s left</span></div>`;
  } else if (P.drill === "stop") {
    const s = P.stopState || { target: DRILLS.stop.targets[0], stops: [] };
    el.innerHTML = `<div class="step"><span class="huge">${s.target ? `Stop at ${s.target} g` : "Done"}</span><span class="togo">${g.toFixed(1)} g</span></div>
      <span class="note">${s.stops.map((x) => `${x.target}: ${x.err >= 0 ? "+" : ""}${x.err.toFixed(1)} g`).join(" · ")}</span>`;
  } else {
    const d = DRILLS.pulse, k = Math.max(0, Math.min(d.count - 1, Math.floor(Math.max(0, t) / d.everyS)));
    const next = (k + 1) * d.everyS, mark = (k + 1) * d.pulseG; // the marks assume 50 g pulses
    el.innerHTML = t < 0 ? `<div class="step"><span class="huge">Get ready</span><span class="togo">${Math.ceil(-t)}</span></div>`
      : `<div class="step"><span class="huge">Pulse ${k + 1}: to ${mark} g</span><span class="togo">${g.toFixed(0)} g</span>
        <span class="note">${k + 1 < d.count ? `next in ${Math.ceil(next - t)} s` : `ends in ${Math.ceil(next - t)} s`}</span></div>`;
  }
}

function finishPractice(cancelled = false) {
  const P = state.practice;
  state.practice = null;
  $("practiceStart").classList.remove("hidden"); $("practiceStop").classList.add("hidden");
  $("practiceLive").classList.add("hidden");
  if (cancelled || !P?.points.length) { $("practiceResult").innerHTML = cancelled && P?.points.length ? `<p class="note">Stopped: not scored.</p>` : ""; return; }
  const res = P.drill === "steady" ? scoreSteady(P.points, P.rate) : P.drill === "stop" ? scoreStops(P.sd.stops) : scorePulses(P.points, DRILLS.pulse);
  if (!res) { $("practiceResult").innerHTML = `<p class="note">Not enough of a pour to score. Try again.</p>`; return; }
  const detail = P.drill === "steady" ? `average ${res.avgRate} g/s, wobble ±${res.wobble} g/s`
    : P.drill === "stop" ? P.sd.stops.map((x) => `${x.target} g: ${x.err >= 0 ? "+" : ""}${x.err.toFixed(1)}`).join(" · ")
    : res.pulses.map((x, i) => `pulse ${i + 1}: ${x.delay >= 0 ? "+" : ""}${x.delay.toFixed(1)} s, ${x.added.toFixed(0)} g`).join(" · ");
  const runs = loadPractice();
  runs.unshift({ id: new Date().toISOString(), date: new Date().toISOString(), drill: P.drill, rate: P.drill === "steady" ? P.rate : null, score: res.score, detail });
  store.set(PRACTICE_KEY, JSON.stringify(runs.slice(0, 300)));
  const st = practiceStats(runs, P.drill);
  $("practiceResult").innerHTML = `<div class="recipe-card"><div class="t">${escapeHtml(DRILLS[P.drill].title)}: <b>${res.score}</b>/100
    ${st.runs > 1 && res.score >= st.best ? " · new best!" : ""}</div><div class="note">${escapeHtml(detail)}</div><div>${escapeHtml(res.tip)}</div></div>`;
  renderPracticeStats();
}

function renderPracticeStats() {
  const runs = loadPractice();
  $("practiceBadge").textContent = runs.length ? `· ${runs.length} runs` : "";
  $("drillHow").textContent = DRILLS[$("drill").value].how;
  $("drillRateWrap").classList.toggle("hidden", $("drill").value !== "steady");
  $("practiceStats").innerHTML = Object.keys(DRILLS).map((k) => {
    const s = practiceStats(runs, k);
    return s ? `${escapeHtml(DRILLS[k].title)}: last ${s.last}, best ${s.best}, average of last 5: ${s.avg5}${s.trend != null ? ` (${s.trend >= 0 ? "+" : ""}${s.trend} vs the 5 before)` : ""} · ${s.runs} runs` : "";
  }).filter(Boolean).join("<br>");
}

// ------------------------------------------------------------------ weighing the dose
function startWeigh() {
  if (!state.link || state.rec || state.armed) return;
  send(CMD.tare);
  state.weigh = { samples: [], target: Number($("dose").value) || myDose(), since: performance.now() };
  $("weighBox").classList.remove("hidden");
  state.dirty = true;
}
function endWeigh() {
  state.weigh = null;
  delete $("weighBox").dataset.ready;
  $("weighBox").classList.add("hidden");
  $("weighBox").innerHTML = "";
}
function renderWeigh() {
  const w = state.weigh, g = state.live.grams ?? 0;
  // ignore the readings from before the tare took effect
  const samples = w.samples.filter((s) => s.at > w.since + 600);
  const steady = steadyWeight(samples);
  const advice = doseAdvice(steady ?? g, w.target);
  const box = $("weighBox");
  if (!box.dataset.ready) {
    box.innerHTML = `<div><b>Weigh the beans.</b> <span class="note">The scale was tared: put your dosing cup or the beans on it.
      Target <input type="number" id="weighTarget" step="0.1" value="${w.target}" style="width:5em"> g.</span></div>
      <div class="big" id="weighG"></div><div id="weighAdvice"></div>
      <div class="controls"><button id="weighUse" class="primary" disabled>Use this dose</button><button id="weighTare">Tare</button><button id="weighCancel">Cancel</button></div>
      <p class="note" style="margin:0">Fix the dose to the target rather than changing the water: it keeps the recipe's ratio.
      Then take the beans off and put the dripper on: <i>Start brew</i> tares again.</p>`;
    box.dataset.ready = "1";
    $("weighTarget").onchange = () => { w.target = Number($("weighTarget").value) || w.target; };
    $("weighTare").onclick = () => { send(CMD.tare); w.since = performance.now(); w.samples = []; };
    $("weighCancel").onclick = endWeigh;
    $("weighUse").onclick = () => {
      const s = steadyWeight(w.samples.filter((x) => x.at > w.since + 600));
      if (!s) return;
      $("dose").value = s; state.doseWeighed = s; state.myDose = s;
      state.link?.write(powderWeightCommand(s));
      saveSettings(); renderRecipeLoaded();
      endWeigh();
      setStatus(`Dose ${s} g weighed. Take the beans off the scale, grind, then put the dripper on and tap Start brew.`);
    };
  }
  $("weighG").textContent = `${g.toFixed(1)} g`;
  $("weighAdvice").innerHTML = steady == null ? `<span class="note">Waiting for a steady reading…</span>`
    : `<span class="${advice.ok ? "ok" : "warn"}">${escapeHtml(advice.text)}</span>`;
  $("weighUse").disabled = steady == null;
  $("weighUse").textContent = steady == null ? "Use this dose" : `Use ${steady.toFixed(1)} g`;
}

/** The scale reports the dose set on it (Ratio mode, firmware ≥ 4): offer it. */
function onScaleDose(grams) {
  if (state.doseSent && Math.abs(grams - state.doseSent.g) < 0.05 && !state.doseSent.ok) { state.doseSent.ok = true; scaleLog(`the scale took the dose: ${grams} g`); }
  if (!(grams > 0) || state.rec || Math.abs(grams - Number($("dose").value)) < 0.05) return;
  setStatus(`The scale's dose is ${grams.toFixed(1)} g.`);
  state.scaleDose = grams;
}

function renderRecipeLoaded() {
  renderRecipeSelect();
  const r = loadRecipes().find((x) => x.id === state.recipeId);
  const changed = r && (r.plan !== $("plan").value.trim() || (r.doseG && r.doseG !== Number($("dose").value)));
  $("recipeLoaded").innerHTML = r
    ? `Recipe: <b>${escapeHtml(r.name)}</b>${changed ? " (edited)" : ""}${grindHtml(r)}${r.waterC ? ` · ${r.waterC} °C` : ""}`
    : loadRecipes().length ? "" : "Save recipes in <i>My recipes</i> to pick them from a list.";
  if (r?.doseG && Math.abs(r.doseG - myDose()) >= 0.5 && !/\(adapted\)$/.test(r.name)) {
    $("recipeLoaded").insertAdjacentHTML("beforeend", `<br>This recipe is for ${r.doseG} g; you usually brew ${myDose()} g.
      <button id="scaleToMine">Scale to ${myDose()} g</button>`);
    $("scaleToMine").onclick = () => scaleAndUse(r, myDose());
  }
}

/** The grinder setting for a recipe, on the brewer's grinder and for the coffee in the hopper. */
function grinderFor(r, coffee) {
  const c = coffee !== undefined ? coffee : loadCoffees().find((x) => x.id === $("coffeeSel").value);
  return grinderSetting(r, { grinder: $("grinder").value || "kultra", roastLevel: c?.roastLevel || "" });
}
function grindText(r) {
  const g = grinderFor(r);
  if (!g) return r.grind ? `grind ${r.grind}` : "";
  return `K-Ultra ${g.exact ? "" : "≈ "}${g.setting}`;
}
function grindHtml(r) {
  const g = grinderFor(r), e = escapeHtml;
  if (!g) return r.grind ? ` · grind ${e(r.grind)}` : "";
  return ` · <b>K-Ultra ${g.exact ? "" : "≈ "}${g.setting}</b> <span class="note">(${e(kultraDial(g.setting))}; ${e(g.why)})</span>`;
}
function loadedMsg(r) {
  const g = grindText(r);
  return `Loaded “${r.name}”.${g ? ` Set the grinder: ${g}` : ""}${r.waterC ? `${g ? "," : ""} kettle ${r.waterC} °C` : ""}.`;
}

function recipeSummary(r) {
  const w = recipeWater(r);
  return [r.doseG && w ? `${r.doseG} g → ${w.waterG} g (1:${w.ratio})` : w ? `${w.waterG} g water` : "",
    grindText(r), r.waterC && `${r.waterC} °C`, r.pourRateGs && `${r.pourRateGs} g/s`,
    w && `pouring ends ${fmtTime(w.timeS).slice(0, -2)}`].filter(Boolean).join(" · ");
}

function renderRecipes() {
  const list = loadRecipes(), e = escapeHtml;
  const filter = $("recipeFilter").value || "all";
  const counts = Object.fromEntries(DRIPPERS.map(([k]) => [k, list.filter((r) => r.dripper === k).length]));
  $("recipeFilter").innerHTML = `<option value="all">All drippers (${list.length})</option>` + DRIPPERS.filter(([k]) => counts[k])
    .map(([k, n]) => `<option value="${k}"${k === filter ? " selected" : ""}>${n} (${counts[k]})</option>`).join("");
  if (filter !== "all" && !counts[filter]) $("recipeFilter").value = "all";
  $("recipesBadge").textContent = list.length ? `· ${list.length}` : "";
  renderRecipeSelect();
  const groups = byDripper(list).filter((g) => $("recipeFilter").value === "all" || g.key === $("recipeFilter").value);
  $("recipeList").innerHTML = groups.length ? groups.map((g) => `<div class="dripper-h">${e(g.name)}</div>` + g.recipes.map((r) =>
    `<div class="recipe-card ${r.id === state.recipeId ? "current" : ""}"><div class="t">${e(r.name)}</div>
      <div class="note">${e(recipeSummary(r))}</div>
      <div class="plan-text">${e(r.plan)}</div>
      ${r.notes ? `<div>${e(r.notes)}</div>` : ""}
      ${r.cues?.length ? `<div class="note">${r.cues.length} spoken cue${r.cues.length > 1 ? "s" : ""}</div>` : ""}
      ${r.source ? `<div class="note">From: ${e(r.source)}</div>` : ""}
      <div class="acts"><button data-act="use" data-id="${e(r.id)}" class="primary">Use</button>
        ${r.doseG ? `<button data-act="scale" data-id="${e(r.id)}">Scale…</button>` : ""}<button data-act="share" data-id="${e(r.id)}">Share</button><button data-act="edit" data-id="${e(r.id)}">Edit</button>
        <button data-act="del" data-id="${e(r.id)}" title="Delete">✕</button></div></div>`).join("")).join("")
    : `<p class="note" style="margin:0">No recipes yet. Save the one you brew, save a coaching's next recipe, or open a recipe link.</p>`;
}

function showRecipeForm(r, isNew) {
  const f = $("recipeForm"), e = escapeHtml;
  f.innerHTML = `<div class="grid4">
      <label style="grid-column:1/-1">Name <input type="text" id="rfName" value="${e(r.name || "")}" placeholder="e.g. 4:6 method, sweet light roast"></label>
      <label>Dripper <select id="rfDripper">${DRIPPERS.map(([k, n]) => `<option value="${k}"${k === r.dripper ? " selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>Dose (g) <input type="number" id="rfDose" step="0.1" value="${r.doseG ?? ""}"></label>
      <label>Grind (K-Ultra number, or words) <input type="text" id="rfGrind" value="${e(r.grind || "")}" placeholder="7.3"></label>
      <label>Water °C <input type="number" id="rfTemp" step="0.5" value="${r.waterC ?? ""}"></label>
      <label>Pour rate (g/s) <input type="number" id="rfRate" step="0.5" value="${r.pourRateGs ?? ""}" placeholder="none"></label>
      <label style="grid-column:1/-1">Plan <input type="text" id="rfPlan" value="${e(r.plan || "")}"></label>
      <label style="grid-column:1/-1">Notes (technique: swirls, pour pattern, Switch open/closed…)
        <textarea id="rfNotes" rows="3">${e(r.notes || "")}</textarea></label></div>
    <div class="controls"><button id="rfSave" class="primary">${isNew ? "Save recipe" : "Save changes"}</button><button id="rfCancel">Cancel</button></div>`;
  f.classList.remove("hidden");
  f.scrollIntoView({ behavior: "smooth", block: "center" });
  $("rfCancel").onclick = () => { f.classList.add("hidden"); f.innerHTML = ""; };
  $("rfSave").onclick = () => {
    let rec;
    try {
      rec = normalizeRecipe({ ...withEditedPlan(r, $("rfPlan").value), name: $("rfName").value, dripper: $("rfDripper").value, doseG: $("rfDose").value, grind: $("rfGrind").value,
        waterC: $("rfTemp").value, pourRateGs: $("rfRate").value, plan: $("rfPlan").value, notes: $("rfNotes").value });
    } catch (err) { $("recipeStatus").textContent = err.message; return; }
    const list = loadRecipes();
    const i = list.findIndex((x) => x.id === rec.id);
    if (i >= 0) list[i] = rec; else list.unshift(rec);
    saveRecipes(list);
    f.classList.add("hidden"); f.innerHTML = "";
    $("recipeStatus").textContent = `Saved “${rec.name}”.`;
    if (isNew) state.recipeId = rec.id;
    else if (rec.id === state.recipeId && !state.rec && !state.armed) useRecipe(rec); // brew what was just saved
    renderRecipes(); renderRecipeLoaded();
  };
}

async function shareRecipe(r) {
  const url = recipeLink(r, location.origin + location.pathname);
  try {
    if (navigator.share) { await navigator.share({ title: r.name, text: `Pour-over recipe: ${r.name}`, url }); return; }
  } catch (err) { if (err?.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(url); $("recipeStatus").textContent = "Link copied. Paste it anywhere to share."; }
  catch { $("recipeStatus").innerHTML = `Copy this link: <input type="text" readonly value="${escapeHtml(url)}">`; selectOnTap($("recipeStatus")); }
}

/** A link ending in #recipe=… : show what it contains and let the brewer add it. */
function handleRecipeLink() {
  state.importHref = location.href;
  let rs;
  try { rs = recipesFromHash(location.hash); } catch (err) { rs = null; showImport(null, err.message); }
  if (rs === null || rs.length) history.replaceState(null, "", location.pathname + location.search);
  if (rs?.length) showImport(rs);
}

function showImport(rs, error) {
  if (state.ui || NEW_UI) { state.imported = { rs, error }; state.ui?.imported(); return; }
  const box = $("recipeImport"), e = escapeHtml;
  box.classList.remove("hidden");
  if (!rs) {
    box.innerHTML = `<b class="err">Recipe link not added</b><span>${e(error)}</span><div class="controls"><button id="riClose">OK</button></div>`;
    $("riClose").onclick = () => box.classList.add("hidden");
    return;
  }
  const known = loadRecipes();
  // links tapped on an iPhone open in Safari, but the scale app (and its saved data) lives in Bluefy
  const wrongBrowser = !("bluetooth" in navigator) && !state.link;
  box.innerHTML = `<h3 style="margin:0">${rs.length > 1 ? `${rs.length} recipes` : "A recipe"} from a link</h3>
    ${wrongBrowser ? `<div class="warnbox"><b>This browser can't reach the scale.</b> On iPhone, links open in Safari, and recipes added here
      stay in Safari. To have them in Bluefy, copy the link and paste it into Bluefy's address bar.
      <div class="controls" style="margin-top:6px"><button id="riCopy">Copy link for Bluefy</button><span class="status" id="riCopied"></span></div></div>` : ""}
    ${rs.map((r) => `<div class="recipe-card"><div class="t">${e(r.name)} <span class="note">· ${e(dripperName(r.dripper))}</span></div>
      <div class="note">${e(recipeSummary(r))}</div><div class="plan-text">${e(r.plan)}</div>
      ${r.steps?.length ? `<div class="note">Pour windows: ${r.steps.map((w) => `${e(w.start)}–${e(w.end)} → ${w.toG} g`).join(" · ")}</div>` : ""}
      ${r.notes ? `<div>${e(r.notes)}</div>` : ""}${r.source ? `<div class="note">From: ${e(r.source)}</div>` : ""}
      ${r.cues.length ? `<div class="note">Spoken during the brew: ${r.cues.map((c) => `<b>${e(c.at)}</b> “${e(c.say)}”`).join(" · ")}</div>` : ""}
      ${known.some((x) => sameRecipe(x, r)) ? `<div class="note">Already in My recipes.</div>` : ""}</div>`).join("")}
    <div class="controls"><button id="riUse" class="primary">${rs.length > 1 ? "Add all, use the first" : "Add and use for my next brew"}</button>
      <button id="riAdd">Just add</button><button id="riNo">Ignore</button></div>`;
  const done = (msg) => { box.innerHTML = `<span>${e(msg)}</span>`; setTimeout(() => box.classList.add("hidden"), 4000); };
  $("riAdd").onclick = () => { const n = addRecipes(rs); done(n ? `Added ${n} to My recipes.` : "Already in My recipes."); };
  $("riUse").onclick = () => {
    addRecipes(rs);
    const r = loadRecipes().find((x) => sameRecipe(x, rs[0]));
    if (!r) return done("Couldn't save the recipe: this phone's storage for the app is full.");
    useRecipe(r);
    done(loadedMsg(r));
  };
  $("riNo").onclick = () => box.classList.add("hidden");
  if ($("riCopy")) $("riCopy").onclick = async () => {
    try { await navigator.clipboard.writeText(state.importHref); $("riCopied").textContent = "Copied. Now open Bluefy and paste it."; }
    catch { $("riCopied").innerHTML = `<input type="text" readonly value="${escapeHtml(state.importHref)}">`; selectOnTap($("riCopied")); }
  };
}

function initRecipes() {
  const opts = DRIPPERS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
  $("dripper").innerHTML = opts;
  $("dripper").value = state.savedDripper || "v60";
  $("dripper").onchange = saveSettings;
  $("grinder").innerHTML = GRINDERS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
  $("grinder").value = state.savedGrinder || "kultra";
  $("grinder").onchange = () => { saveSettings(); renderRecipeLoaded(); renderRecipes(); };
  $("recipeFilter").onchange = renderRecipes;
  $("saveRecipe").onclick = () => {
    let draft;
    try {
      draft = normalizeRecipe({ id: null, name: "", dripper: $("dripper").value, plan: $("plan").value, doseG: $("dose").value,
        pourRateGs: $("targetRate").value, cues: state.cues, source: "Saved from my brew" });
    } catch (err) { $("recipeStatus").textContent = err.message; return; }
    const last = loadHistory()[0]?.taste;
    showRecipeForm({ ...draft, name: "", grind: last?.grind || "", waterC: last?.waterC ?? null }, true);
  };
  $("recipeList").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const list = loadRecipes(), r = list.find((x) => x.id === b.dataset.id); if (!r) return;
    const act = b.dataset.act;
    if (act === "use") { useRecipe(r); $("recipeStatus").textContent = loadedMsg(r); $("plan").scrollIntoView({ behavior: "smooth", block: "center" }); }
    if (act === "share") shareRecipe(r);
    if (act === "scale") {
      const v = prompt(`Scale “${r.name}” (${r.doseG} g) to what dose, in grams?`, String(myDose()));
      if (v) scaleAndUse(r, Number(v.replace(",", ".")));
    }
    if (act === "edit") showRecipeForm(r, false);
    if (act === "del" && confirm(`Delete the recipe “${r.name}”?`)) { list.splice(list.indexOf(r), 1); saveRecipes(list); renderRecipes(); renderRecipeLoaded(); }
  };
  $("plan").addEventListener("input", renderRecipeLoaded);
  $("recipeSel").onchange = () => {
    const v = $("recipeSel").value;
    if (v === "__current") return;
    if (v === "__default") {
      $("plan").value = DEFAULT_PLAN; state.recipeId = null; state.cues = [];
      saveSettings(); renderRecipeLoaded(); renderRecipes();
      return;
    }
    const r = loadRecipes().find((x) => x.id === v);
    if (r) useRecipe(r);
  };
  renderRecipes();
  renderRecipeLoaded();
  handleRecipeLink();
  window.addEventListener("hashchange", handleRecipeLink);
}

// ------------------------------------------------------------------ beans library
function loadCoffees() {
  try { return JSON.parse(store.get(COFFEES_KEY)) || []; } catch { return []; }
}
function saveCoffees(list) {
  if (store.set(COFFEES_KEY, JSON.stringify(list))) return true;
  // storage full: keep every record, drop the photos of all but the newest few
  return store.set(COFFEES_KEY, JSON.stringify(list.map((c, i) => (i > 5 ? { ...c, photo: null } : c))));
}

/** Load a photo and return it as JPEG base64 (no data: prefix), at most `max` pixels on the long side. */
function shrinkPhoto(file, max, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL("image/jpeg", quality).split(",")[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That photo couldn't be opened. Try a JPEG or a screenshot.")); };
    img.src = url;
  });
}

/** A new coffee from photos of its bag: Claude reads the label, the brewer checks it. say(text, isError) reports progress. */
async function readBag(files, say) {
  let coffee = { id: `c-${Date.now()}`, status: "sealed", addedAt: new Date().toISOString() };
  try {
    say("Preparing the photos…");
    coffee.photo = `data:image/jpeg;base64,${await shrinkPhoto(files[0], 320, 0.7)}`;
    const big = await Promise.all(files.map((f) => shrinkPhoto(f, 1568, 0.85)));
    const apiKey = store.get(KEY_KEY);
    if (!apiKey) say("No Claude API key yet (see Coach settings), so fill the details in by hand.");
    else {
      say("Claude is reading the label… (about 10–20 s)");
      coffee = mergeLabel(coffee, await readBeanLabel({ apiKey, images: big.map((data) => ({ data })), profile: store.get(PROFILE_KEY) }));
      say("Check the details, fix anything it misread, and save.");
    }
  } catch (err) { say(`${err.message} You can still fill the details in by hand.`, true); }
  return coffee;
}

function initBeans() {
  $("beanPhotoBtn").onclick = () => $("beanPhoto").click();
  $("beanManual").onclick = () => showBeanForm({ id: `c-${Date.now()}`, status: "open", addedAt: new Date().toISOString() });
  $("beanPhoto").onchange = async (e) => {
    const files = [...e.target.files].slice(0, 3);
    e.target.value = "";
    if (!files.length) return;
    const st = $("beanStatus"); st.classList.remove("err");
    $("beanPhotoBtn").disabled = true;
    const coffee = await readBag(files, (text, bad) => { st.textContent = text; st.classList.toggle("err", !!bad); });
    $("beanPhotoBtn").disabled = false;
    showBeanForm(coffee);
  };
  $("coffeeSel").onchange = () => {
    renderRecipeLoaded();
    const c = loadCoffees().find((x) => x.id === $("coffeeSel").value);
    if (c) $("name").value = coffeeTitle(c);
    else if (usingLibrary()) $("name").value = "";
    state.savedCoffeeId = $("coffeeSel").value;
    saveSettings(); renderCoffeeInfo();
    if (!state.exp) renderExperiment(); // a new experiment starts on the coffee you're brewing
  };
  $("dlBeans").onclick = () => {
    const h = loadHistory();
    const coffees = loadCoffees().map((c) => ({ ...c, daysOffRoast: daysOffRoast(c.roastDate), stats: coffeeStats(c, h) }));
    saveFile(`my-coffees-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ app: "pourover-coach-webapp", kind: "coffees", format: 1, coffees }, null, 1), "application/json");
  };
  $("beanList").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const list = loadCoffees(); const c = list.find((x) => x.id === b.dataset.id); if (!c) return;
    const act = b.dataset.act;
    if (act === "use") { renderCoffeeSelect(c.id); $("coffeeSel").onchange(); $("coffeeSel").scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (act === "edit") { showBeanForm(c); return; }
    if (act === "open") { c.status = "open"; c.opened = new Date().toISOString().slice(0, 10); }
    if (act === "finish") c.status = "finished";
    if (act === "del") { if (!confirm(`Delete ${coffeeTitle(c)}? Its brews stay in your history.`)) return; list.splice(list.indexOf(c), 1); }
    saveCoffees(list); renderBeans(); renderCoffeeSelect(); renderCoffeeInfo();
  };
  renderBeans();
  renderCoffeeSelect(state.savedCoffeeId);
  renderCoffeeInfo();
}

function showBeanForm(c) {
  const f = $("beanForm"), e = escapeHtml;
  f.innerHTML = `${c.photo ? `<img src="${c.photo}" alt="" style="width:96px;border-radius:8px">` : ""}
    <div class="grid4">${COFFEE_FIELDS.map(([k, label]) => `<label>${label}<input type="${k === "roastDate" ? "date" : "text"}" data-k="${k}" value="${e(c[k] || "")}"></label>`).join("")}</div>
    ${c.otherText ? `<p class="note" style="margin:0">Also on the bag: ${e(c.otherText)}</p>` : ""}
    ${c.startingPoint ? `<p style="margin:0"><b>Starting point:</b> ${e(c.startingPoint)}</p>` : ""}
    <div class="controls"><button id="beanSave" class="primary">Save coffee</button><button id="beanCancel">Cancel</button></div>`;
  f.classList.remove("hidden");
  f.scrollIntoView({ behavior: "smooth", block: "start" });
  $("beanCancel").onclick = () => { f.classList.add("hidden"); f.innerHTML = ""; $("beanStatus").textContent = ""; };
  $("beanSave").onclick = () => {
    for (const inp of f.querySelectorAll("input[data-k]")) c[inp.dataset.k] = inp.value.trim();
    const list = loadCoffees();
    const i = list.findIndex((x) => x.id === c.id);
    if (i >= 0) list[i] = c; else list.unshift(c);
    if (!saveCoffees(list)) { $("beanStatus").textContent = "This browser couldn't store it (storage full or private mode)."; return; }
    f.classList.add("hidden"); f.innerHTML = "";
    $("beanStatus").textContent = `Saved ${coffeeTitle(c)}. It's selected for your next brew.`;
    renderBeans();
    renderCoffeeSelect(c.id); $("coffeeSel").onchange();
  };
}

/** Once there are coffees in the library, the coffee is always picked from it (no typing); before that, it's typed. */
const usingLibrary = () => loadCoffees().length > 0;

/** <option>s for the coffees in the library: open and sealed bags first, finished ones last (marked). */
function coffeeOptions(selected, withFinished) {
  const rank = { open: 0, sealed: 1, finished: 2 };
  const list = loadCoffees().filter((c) => withFinished || c.status !== "finished" || c.id === selected)
    .sort((a, b) => (rank[a.status] ?? 1) - (rank[b.status] ?? 1));
  return list.map((c) => `<option value="${escapeHtml(c.id)}"${c.id === selected ? " selected" : ""}>${escapeHtml(coffeeTitle(c))}${
    c.status === "finished" ? " (finished)" : c.status === "sealed" ? " (sealed)" : ""}</option>`).join("");
}

function renderCoffeeSelect(selected = $("coffeeSel").value) {
  const lib = usingLibrary();
  $("coffeeSelWrap").classList.toggle("hidden", !lib);
  $("nameWrap").classList.toggle("hidden", lib);
  $("coffeeSel").innerHTML = `<option value="">– choose a coffee –</option>` + coffeeOptions(selected, false);
  renderTasteCoffee();
}

/** The tasting form's coffee: a list once the library has coffees (including finished ones, for older brews). */
function renderTasteCoffee(selected = $("tCoffeeSel").value) {
  const lib = usingLibrary();
  $("tCoffeeSelWrap").classList.toggle("hidden", !lib);
  $("tCoffeeWrap").classList.toggle("hidden", lib);
  if (lib) $("tCoffeeSel").innerHTML = `<option value="">– choose –</option>` + coffeeOptions(selected, true);
}

function beanLine(c) {
  const d = daysOffRoast(c.roastDate);
  return [[c.country, c.region].filter(Boolean).join(", "), c.process, c.variety].filter(Boolean).join(" · ")
    + (d != null ? ` · roasted ${d} days ago (${restNote(d)})` : "");
}

function renderCoffeeInfo() {
  const el = $("coffeeInfo"), e = escapeHtml;
  const c = loadCoffees().find((x) => x.id === $("coffeeSel").value);
  if (!c) { el.classList.add("hidden"); return; }
  const best = coffeeStats(c, loadHistory()).best;
  el.innerHTML = `${e(beanLine(c))}${c.tastingNotes ? ` · roaster's notes: ${e(c.tastingNotes)}` : ""}
    ${best ? `<br>Your best so far, ${best.rating}/10 on ${e(best.date)}: ${best.dose ?? "?"} g, grind ${e(best.grind || "?")}, ${best.waterC ?? "?"} °C · <span class="plan-text">${e(best.plan || "")}</span>`
      : c.startingPoint ? `<br>Starting point: ${e(c.startingPoint)}` : ""}`;
  el.classList.remove("hidden");
}

function renderBeans() {
  const list = loadCoffees(), h = loadHistory(), e = escapeHtml;
  $("beansBadge").textContent = list.length ? `· ${list.filter((c) => c.status !== "finished").length} in use or in stock` : "";
  $("beanList").innerHTML = list.length ? list.map((c) => {
    const st = coffeeStats(c, h);
    return `<div class="bean ${c.status === "finished" ? "finished" : ""}">
      ${c.photo ? `<img src="${c.photo}" alt="">` : `<div class="noimg"></div>`}
      <div><div class="t">${e(coffeeTitle(c))} <span class="note">· ${e(c.status || "")}</span></div>
        <div class="note">${e(beanLine(c))}</div>
        ${c.tastingNotes ? `<div class="note">Roaster's notes: ${e(c.tastingNotes)}</div>` : ""}
        ${st.brews ? `<div class="note">${st.brews} brew${st.brews > 1 ? "s" : ""}${st.avgRating != null ? ` · average ${st.avgRating}/10 · best ${st.best.rating}/10` : ""}</div>` : ""}
        <div class="acts"><button data-act="use" data-id="${e(c.id)}">Brew this</button><button data-act="edit" data-id="${e(c.id)}">Edit</button>
          ${c.status === "sealed" ? `<button data-act="open" data-id="${e(c.id)}">Opened today</button>` : ""}
          ${c.status !== "finished" ? `<button data-act="finish" data-id="${e(c.id)}">Finished</button>` : ""}
          <button data-act="del" data-id="${e(c.id)}" title="Delete">✕</button></div></div></div>`;
  }).join("") : `<p class="note" style="margin:0">No coffees yet.</p>`;
}

// ------------------------------------------------------------------ guided tasting
let guideTimer = null;
function initGuide() {
  $("guideBtn").onclick = () => { state.guideStep = 0; renderGuide(); $("tasteArea").scrollIntoView({ behavior: "smooth", block: "start" }); };
  $("training").innerHTML = `<p class="note" style="margin:0">A few minutes each, with things from your kitchen. Try one or two a week:
    within a month the tasting form will feel much easier.</p>` + TRAINING.map((x) => `<div><b>${escapeHtml(x.title)}</b>
    <div class="note">You need: ${escapeHtml(x.what)}</div><div>${escapeHtml(x.how)}</div><div class="note">Trains: ${escapeHtml(x.learn)}</div></div>`).join("");
}

function stopGuide() {
  clearInterval(guideTimer); guideTimer = null;
  state.guideStep = null;
  $("tasteArea").classList.remove("guiding");
  $("guide").classList.add("hidden");
  for (const el of $("tasteArea").querySelectorAll("[data-step].active")) el.classList.remove("active");
}

function renderGuide() {
  const i = state.guideStep, step = TASTING_STEPS[i], e = escapeHtml, last = i === TASTING_STEPS.length - 1;
  clearInterval(guideTimer); guideTimer = null;
  $("tasteArea").classList.add("guiding");
  for (const el of $("tasteArea").querySelectorAll("[data-step]")) el.classList.toggle("active", el.dataset.step === step.show);
  const g = $("guide");
  g.classList.remove("hidden");
  g.innerHTML = `<div class="step">Step ${i + 1} of ${TASTING_STEPS.length}</div><div class="title">${e(step.title)}</div>
    <div>${e(step.text)}</div><div class="tip">${e(step.tip)}</div>
    ${step.wait ? `<div class="note" id="guideWait"></div>` : ""}
    <div class="controls">${i ? `<button id="guideBack">Back</button>` : ""}
      <button id="guideNext" class="primary">${last ? "Done" : "Next"}</button>
      <button id="guideExit">Show the whole form</button></div>`;
  $("guideNext").onclick = () => {
    if (last) { stopGuide(); $("coachBtn").scrollIntoView({ behavior: "smooth", block: "center" }); }
    else { state.guideStep++; renderGuide(); }
  };
  if ($("guideBack")) $("guideBack").onclick = () => { state.guideStep--; renderGuide(); };
  $("guideExit").onclick = stopGuide;
  if (step.wait) {
    const until = Date.now() + step.wait * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((until - Date.now()) / 1000));
      if (!$("guideWait")) { clearInterval(guideTimer); return; }
      $("guideWait").textContent = left ? `Timer ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} (or tap Next when you're ready)` : "Time to taste.";
      if (!left) {
        clearInterval(guideTimer); guideTimer = null;
        if ($("speakCues").checked && "speechSynthesis" in window) { try { speechSynthesis.speak(new SpeechSynthesisUtterance("Time to taste")); } catch { /* no speech */ } }
      }
    };
    tick(); guideTimer = setInterval(tick, 1000);
  }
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
$("start").onclick = showPreBrew;
$("stop").onclick = stopBrew;
$("dry").onclick = markDry;
$("tare").onclick = () => {
  setTimeout(() => send(CMD.tare)); // after the brew knows about it
  if (state.armed) { state.arm = { zeroSeen: false, buf: [], warned: false, tares: [...(state.arm?.tares || []), new Date().toISOString()] }; setStatus("Tared. Waiting for water…"); }
  else if (state.rec) { state.rec.tareEvents.push(new Date().toISOString()); state.tare?.tapped(performance.now(), state.live.grams ?? 0); }
};
$("practiceStart").onclick = startPractice;
$("testTones").onclick = async () => {
  primeAudio();
  const seq = ["tick", "tick", "tick", "go", "stop", "slow", "fast", "valve"];
  let ok = true;
  for (const [i, n] of seq.entries()) { await new Promise((r) => setTimeout(r, i ? 700 : 300)); ok = (await beeper.play(n)) && ok; }
  setStatus(ok ? "Tones: 3-2-1 ticks, go, the stop double beep, the low (pour faster) and high (pour slower) tones, then the falling valve tone. Heard nothing? Check the volume buttons."
    : "The phone blocked the tones. Tap Test tones again; if it still fails, use spoken cues.");
};
$("practiceStop").onclick = () => finishPractice(state.practice?.drill !== "stop" || !state.practice?.sd?.stops.length);
$("drill").onchange = renderPracticeStats;
renderPracticeStats();
$("weighBtn").onclick = () => (state.weigh ? endWeigh() : startWeigh());
$("dose").addEventListener("change", () => { if (Number($("dose").value) > 0) { state.myDose = Number($("dose").value); saveSettings(); } });
$("backupBtn").onclick = backupAll;
$("restoreBtn").onclick = () => $("restoreFile").click();
$("restoreFile").onchange = (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) restoreFrom(f); };
$("camOn").onchange = (e) => setCamera(e.target.checked);
$("camFlip").onclick = () => cam?.on && !cam.recording && setCamera(true, cam.facing === "user" ? "environment" : "user");
$("reset").onclick = () => send(CMD.timerReset);
$("smoothing").onchange = (e) => send(CMD.flowSmoothing, e.target.checked ? 1 : 0);
for (const id of ["plan", "dose", "name", "autostart", "targetRate", "dripperG", "tones", "fullGuide"]) $(id).addEventListener("change", saveSettings);
$("dlJson").onclick = () => {
  if (!state.last) return;
  const stored = loadHistory().find((b) => (b.id || b.date) === state.lastId);
  saveFile(exportFileName(state.last, "json"), JSON.stringify(stored || toExportJson(state.last), null, 1), "application/json");
};
$("dlCsv").onclick = () => state.last && saveFile(exportFileName(state.last, "csv"), toCsv(state.last), "text/csv");
$("history").onclick = (e) => {
  const h = loadHistory();
  const dl = e.target.dataset.dl, del = e.target.dataset.del, view = e.target.dataset.view;
  if (view !== undefined) { flushTaste(); openBrew(loadHistory()[view]); }
  if (dl !== undefined) { const b = h[dl]; saveFile(exportFileName({ startedAt: b.date }, "json"), JSON.stringify(b, null, 1), "application/json"); }
  if (del !== undefined && confirm("Delete this brew from the history?")) { h.splice(del, 1); saveHistory(h); renderHistory(); }
};

if (!("bluetooth" in navigator)) { $("unsupported").classList.remove("hidden"); $("connect").disabled = true; }
loadSettings();
// brews measured before the curve was cleaned (spikes, set-up before the water): measure them again, once
try {
  const h = loadHistory();
  let n = 0;
  for (const b of h) if (b.points?.length && b.summary && b.summary.analysisVersion !== ANALYSIS_VERSION) { b.summary = resummarise(b) || b.summary; n++; }
  if (n) saveHistory(h);
} catch { /* keep the old summaries */ }
loadExperiment();
initCoach();
renderExperiment();
initBeans();
initGuide();
initRecipes();
$("ver").textContent = `Version ${APP_VERSION}`;
$("expPanel").addEventListener("toggle", () => { if ($("expPanel").open && !state.exp) renderExperiment(); });
// the steps start open until you've recorded a few brews; your open/closed choice is remembered
{
  const seen = store.get("pourover-coach-howto");
  $("howTo").open = seen === null ? loadHistory().length < 3 : seen === "open";
  $("howTo").addEventListener("toggle", () => store.set("pourover-coach-howto", $("howTo").open ? "open" : "closed"));
}
renderHistory();
restoreLive();
requestAnimationFrame(render);

// ------------------------------------------------------------------ the new app (?ui=new)
// It has its own screens and uses this page as its engine: the scale, the recording, the stored brews and the coach.
if (NEW_UI) {
  import("./shell.js").then((m) => m.start({ state, $, store, screen, openScreen, startBrew, send, saveSettings, saveFile, shareFile, setCamera,
    loadHistory, saveHistory, updateHistory, loadCoffees, saveCoffees, loadRecipes, saveRecipes, addRecipes, renderCoffeeSelect, grinderFor, grindValue,
    brewChanges, coachEntry, readBag, saveExperiment, loadPractice, startPractice, finishPractice, startWeigh, endWeigh, primeAudio, beeper, backupAll, restoreFrom,
    lastBackupAt, KEY_KEY, PROFILE_KEY, APP_VERSION })).catch((err) => { console.error(err); setStatus("The new app didn't load. Reload, or open the page without ?ui=new."); });
}
