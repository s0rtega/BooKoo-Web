// The full-screen pouring guide: one instruction at a time, readable from where you pour.
// While pouring, the big number is what the scale shows, with the target smaller under it.
// It only draws: app.js feeds it a view of the brew several times a second and handles the buttons.
import { mm, stepText } from "./steps.js";

const I = (d, s = 26, x = "") => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${x}>${d}</svg>`;
const V = { // a Switch: cone, and a gate that is shut (bar across, water above) or open (gap, drops below)
  closed: '<path d="M4 4h16l-5 9H9z"/><path d="M6.5 8.5h11" /><path d="M5 17h14" stroke-width="3.4"/>', open: '<path d="M4 4h16l-5 9H9z"/><path d="M4 17h4M16 17h4" stroke-width="3.4"/><path d="M12 15v6"/>' };
const IC = { pour: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>', water: '<path d="M10 4a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>',
  swirl: '<path d="M20 12a8 8 0 1 1-3-6.200"/><path d="M17 2v4h-4"/>', stir: '<path d="M6 4l6 12"/><path d="M5 18c4 3 10 3 14 0"/>', end: '<path d="M12 20V6M6 11l6-6 6 6"/>', note: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 16h.01"/>', bypass: '<path d="M6 9h12v11H6z"/><path d="M12 2v10M9 9l3 3 3-3"/>', scale: '<path d="M4 8h16v11H4z"/><path d="M9 14h6"/>', plus: '<path d="M12 5v14M5 12h14"/>', cam: '<path d="M3 7h12v10H3zM15 11l6-3v8l-6-3"/>' };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase()), low = (s) => s.replace(/^./, (c) => c.toLowerCase());
const BIG = (unit, detail = "") => `<div><div class="huge num" id="bsBig"></div><div class="unit" id="bsUnit">${unit}</div></div>${detail ? `<div class="det">${detail}</div>` : ""}`;
const icon = (k, to) => I(k === "valve" ? V[to] : IC[k] || IC.note, 24, 'class="v" stroke-width="1.6"');

/*
 * The view (v) app.js passes to paint():
 *   phase   "armed" (waiting for water) | "brew" | "lift" (bed dry) | "bypass" (water into the server)
 *   out     what StepGuide says · guide, tl, kp: the guide, its timeline and the kettle plan
 *   t       seconds since the first water · grams: water poured · reading: what the scale itself shows
 *   moving  the weight is jumping about (stirring, a push): the guide isn't counting it
 *   shift   reading − grams (coffee added after the tare, or a tare during the brew)
 *   flow, live (is the scale talking to us), link, dose, dryAt, addG, warnG (weight on the scale before the water)
 *   camera  null | "on" | "off" · awake: can the browser keep the screen on
 */
export class BrewScreen {
  /** act(name): "cancel" "tare" "stop" "dry" "undo" "skip" "page" "reconnect" "tones" "done" */
  constructor(root, act) {
    this.root = root; this.open = false; this.act = act;
    root.addEventListener("click", (e) => {
      const b = e.target.closest("[data-bs]"); if (!b || !this.open) return;
      if (b.closest("#bsCtl") && performance.now() < this.guard) return; // the buttons just changed places: that tap was for the old one
      const a = b.dataset.bs;
      if (a === "ask") this.conf = performance.now() + 6000;
      else if (a === "keep") this.conf = 0;
      else if (a === "more" || a === "less") this.more = a === "more";
      else { if (a !== "tones") this.more = false; act(a); }
      this.drawControls(); this.drawMore();
    });
    addEventListener("resize", () => { this.fit = 0; this.fitText(); });
  }
  $(id) { return this.root.querySelector("#" + id); }
  set(id, text) { const el = this.$(id); if (el && el.textContent !== text) el.textContent = text; }
  html(id, html) { const el = this.$(id); if (el && el.bsHtml !== html) { el.bsHtml = html; el.innerHTML = html; return true; } return false; }
  show() {
    if (this.open) return;
    Object.assign(this, { open: true, key: "", conf: 0, more: false, fit: 0, guard: 0, tlKey: "", v: null });
    this.root.innerHTML = `<div class="in"><div class="meter"><span id="bsClk"></span><span id="bsRight"></span></div><div class="chips" id="bsChips"></div>
      <div class="hero" id="bsHero"></div><div class="nexts" id="bsNext"></div><div class="tl" id="bsTl" aria-hidden="true"></div><div class="ctl" id="bsCtl"></div></div>
      <div id="bsMore"></div><div id="bsToast" role="status"></div><div id="bsSay" class="vh" aria-live="assertive"></div>`;
    this.root.classList.remove("hidden"); document.body.classList.add("brewing");
  }
  hide() { if (!this.open) return; this.open = false; this.root.classList.add("hidden"); this.root.innerHTML = ""; document.body.classList.remove("brewing"); }
  toast(text) { const el = this.$("bsToast"); if (!el) return; el.textContent = text; clearTimeout(this.tt); this.tt = setTimeout(() => { el.textContent = ""; }, 4000); }

  /** Grams the way the scale's own display shows them. */
  onScale(g) { return Math.round(g + this.v.shift); }
  stepText(x) { return stepText(x, this.v.shift); }
  /** How far a step will move because of the pour going on now. */
  lateFor(x) { const c = this.v.live && this.v.guide.pending(this.v.t); return c && x.n > c.n && x.at >= c.end - 0.6 ? c.d : 0; }
  overAll() { return this.v.live ? this.v.grams - this.v.tl.pours.at(-1).to : 0; }
  ratio() { const g = this.v.grams + (this.v.tl.bypass?.addG || 0); return this.v.dose ? `about 1:${(g / this.v.dose).toFixed(1)}` : `${Math.round(g)} g of water`; }

  paint(v) {
    if (!this.open) return;
    this.v = v;
    const { tl } = v, o = v.out, hero = this.$("bsHero");
    const ph = v.phase === "brew" ? o.phase : v.phase === "armed" && v.warnG && !v.timer ? "warn" : v.phase;
    this.ph = ph;
    const reading = v.reading == null ? "–" : v.reading.toFixed(1), pouring = v.live && (ph === "pour" || ph === "stop" || ph === "bypass");
    this.set("bsClk", ph === "drain" || ph === "bypass" ? "" : mm(Math.floor(v.t))); // draining: the one clock is the big number
    // the weight is the big number while pouring; otherwise it stays in the corner
    this.html("bsRight", v.timer ? "<small>timer only</small>" : !v.live && ph !== "armed" ? (v.link ? "<small>no signal from the scale</small>" : `<button class="btn" data-bs="reconnect">Reconnect scale</button>`)
      : pouring ? (ph === "bypass" ? "" : `<small>Pour ${o.item.i + 1} of ${tl.pours.length}</small>`)     : `${v.moving ? "<small>not water</small> " : ""}${reading} g`);
    this.drawChips();
    this.drawTimeline();
    const b = v.phase === "brew" ? [o.item?.n, o.band?.n, o.soon?.n, o.poursDone, o.over > 0, ph === "stop" ? this.overAll() > 15 : o.over, o.moved > 0, o.covered, o.late, o.short, o.rolled] : [];
    const key = [ph, v.live, v.shift, v.awake, ph === "warn" ? Math.round(v.warnG) : 0, ...b].join();
    if (key !== this.key) { // the picture is rebuilt only when it changes, so nothing moves under a finger
      this.key = key;
      hero.className = `hero ${ph === "count" ? "ready" : ph === "bypass" ? "pour" : ph === "lift" ? "action" : ph === "stop" ? (o.over ? "over" : "pour") : ph}`;
      hero.innerHTML = this[`hero_${ph}`](o);
      this.set("bsSay", hero.querySelector(".verb")?.textContent || "");
      this.drawControls(); this.fitText();
    }
    this.numbers(ph, o, reading);
    this.drawNext(ph, o);
    if (this.conf && performance.now() > this.conf) { this.conf = 0; this.drawControls(); }
    if (performance.now() - (this.fitAt || 0) > 300) { this.fitAt = performance.now(); this.fitText(); }
  }
  numbers(ph, o, reading) {
    const v = this.v, big = this.$("bsBig"); if (!big) return;
    const s = (n) => (n >= 60 ? mm(Math.ceil(n)) : String(Math.max(0, Math.ceil(n))));
    if (ph === "count") this.set("bsBig", String(Math.max(1, Math.ceil(v.count))));
    else if (v.live && (ph === "pour" || ph === "stop" || ph === "bypass")) this.set("bsBig", reading);
    else if (ph === "pour") this.set("bsBig", s(o.count));
    else if (ph === "drain") this.set("bsBig", mm(Math.floor(v.t)));
    else if (o?.count != null) { this.set("bsBig", s(o.count)); this.set("bsUnit", o.count >= 60 ? "minutes to go" : ph === "action" ? "seconds left" : "seconds to go"); }
    big.classList.toggle("txt", big.textContent.length > 3);
    if (ph === "stop" && o.over) this.set("bsUnit", `${o.over} g over ${this.onScale(o.item.to)} g`);
    if (ph === "pour" && v.live) {
      const x = o.item, pct = (g) => `${Math.max(0, Math.min(100, (g - x.from) / (x.to - x.from) * 100))}%`;
      this.$("bsFill").style.width = pct(v.grams);
      const mark = this.$("bsMark"); mark.hidden = o.should == null || o.waiting; mark.style.left = pct(o.should ?? 0);
      const R = x.rate || (x.to - x.from) / Math.max(1, x.end - x.at), f = v.flow, at = `${f.toFixed(1)} g/s`;
      this.set("bsRate", v.moving ? "Movement: not counted" : o.waiting ? (v.t - x.at > 5 ? "Start pouring, no rush" : "Start pouring") : f < 0.8 ? (o.count > 3 ? "Keep pouring" : "\u00a0")
        : !x.rate && x.soft ? `Pouring, ${at}` : f > R * 1.25 ? `▼ Slower, ${at}` : f < R * 0.75 && v.t - x.at > 2.5 ? `▲ Faster, ${at}` : `● Steady, ${at}`);
    }
    if (ph === "bypass") this.$("bsFill").style.width = `${Math.max(0, Math.min(100, (v.reading ?? 0) / v.addG * 100))}%`;
  }
  drawChips() {
    const v = this.v, armed = v.phase === "armed" || v.phase === "count", o = v.out, st = v.tl.start;
    const valve = armed ? st.valve : o.valve, tc = armed ? st.waterC : o.waterC, cools = v.tl.items.some((x) => x.kind === "water");
    const fresh = (k) => (!armed && v.t - o.changed[k] < 8 ? " new" : "");
    const cam = v.camera && !valve ? `<div>${I(IC.cam)}<span>${v.camera === "on" ? "Recording" : armed ? "Camera" : "No video"}</span></div>` : "";
    this.html("bsChips", ["lift", "bypass"].includes(v.phase) ? "" : (valve ? `<div class="${valve === "closed" ? "cl" : ""}${fresh("valve")}">${I(V[valve])}<span><small>Valve should be</small>${valve.toUpperCase()}</span></div>` : "")
      + (cools || (tc && !valve) ? `<div class="${fresh("water").trim()}">${I(IC.water)}<span><small>Kettle should be</small>${tc ? `${tc} °C` : "cooler"}</span></div>` : "") + cam);
  }
  drawTimeline() {
    const v = this.v, d = v.guide.delay, end = Math.max(v.tl.dryBy || 0, ...v.tl.items.map((x) => (x.end || x.at) + 40));
    const key = `${d}|${Math.round(end)}`;
    if (key !== this.tlKey) {
      this.tlKey = key;
      this.$("bsTl").innerHTML = v.tl.items.map((x) => (x.kind === "pour" ? `<i style="left:${x.at / end * 100}%;width:${(x.end - x.at) / end * 100}%"></i>` : `<b style="left:${x.at / end * 100}%"></b>`)).join("") + `<u id="bsNow"></u>`;
    }
    this.$("bsTl").style.visibility = ["lift", "bypass"].includes(v.phase) ? "hidden" : "";
    this.$("bsNow").style.left = `${Math.min(100, v.t / end * 100)}%`;
  }
  drawNext(ph, o) {
    const v = this.v, tl = v.tl, armed = v.phase === "armed" || v.phase === "count";
    const up = armed ? tl.items[0] : v.phase !== "brew" ? null : ph === "stop" ? tl.items.find((x) => x.n > o.item.n && !(x.kind === "pour" && x.i < v.guide.p)) : o.next;
    const row = (t, k, to, text) => `<span class="k">${armed ? "First" : "Then"}</span>${t == null ? "" : `<span class="num">${mm(t)}</span>`}${I(k === "valve" ? V[to] : IC[k] || IC.note, 28)}<span>${text}</span>`;
    this.html("bsNext", up ? row(armed ? up.at : Math.max(up.at + this.lateFor(up), v.t + (ph === "action" ? o.count : 0)), up.kind, up.to, this.stepText(up))
      : v.phase === "brew" ? row(null, "end", null, `Bed dry, lift off${tl.bypass ? `, add ${tl.bypass.addG} g` : ""}`) : "");
  }
  drawControls() {
    const v = this.v, ph = this.ph; if (!v) return;
    const b = (a, text, cls = "") => `<button class="btn ${cls}" data-bs="${a}">${text}</button>`;
    const html = this.conf ? b("keep", "Keep brewing", "pri grow") + b("stop", "End and save", "danger")
      : ph === "warn" ? b("tare", "Tare", "pri grow") + b("cancel", "Cancel")
      : ph === "count" ? b("cancel", "Cancel", "grow")
      : ph === "armed" && v.timer ? b("cancel", "Cancel") + b("go", "Start and pour", "pri grow")
      : ph === "armed" ? b("cancel", "Cancel") + b("tare", "Tare", "grow")
      : ph === "lift" ? b("undo", "Undo, still brewing", "grow") + b("stop", "Finish")
      : ph === "bypass" ? b("done", "Done", "pri grow")
      : b("ask", "Stop") + (ph === "drain" ? b("dry", "Bed dry", "pri grow") : `<span class="grow"></span>`) + b("more", "More");
    if (this.html("bsCtl", html)) this.guard = performance.now() + 1000;
  }
  drawMore() {
    const v = this.v; if (!v) return;
    const row = (a, t, s) => `<button data-bs="${a}"><b>${t}</b><span>${s}</span></button>`;
    this.html("bsMore", !this.more ? "" : `<button class="shade" data-bs="less" aria-label="Close"></button><div class="sheet"><h2>Still brewing</h2>
      ${v.live ? row("tare", "Tare the scale", "Your water count carries on. The targets change to match the scale.") : ""}
      ${v.live && this.ph === "pour" ? row("skip", "Skip the rest of this pour", "Moves on to the next step.") : ""}
      ${row("tones", `Tones: ${v.tones ? "on" : "off"}`, v.tones ? "Tap to switch them off." : "Tap to switch them on.")}
      ${v.ui ? row("page", "Look around the app", "The brew keeps running. A bar at the top brings you back.") : row("page", "Show the full page", "Charts and all the old buttons. The brew keeps running.")}
      <button class="btn" data-bs="less">Close</button></div>`);
  }
  /** One calm line on the waiting screen: grams over, a pour that ran late, or one that stopped short. */
  note(o) {
    const v = this.v, nx = v.tl.pours[v.guide.p], out = [], two = o.moved && (o.over || o.covered || o.short >= 3);
    if (o.covered) out.push(two ? `${o.over ? `${o.over} g over, n` : "N"}ext pour skipped.` : `${o.over ? `${o.over} g over. ` : ""}That covered the next pour too, so it's skipped.`);
    else if (o.over && nx) { const g = Math.max(0, Math.round(nx.to - v.grams)); out.push(two ? `${o.over} g over, next pour ${g} g.` : `${o.over} g over: the next pour is ${g} g instead of ${Math.round(nx.to - nx.from)} g.`); }
    else if (o.short >= 3 && nx) out.push(two ? `${o.short} g short, next pour adds it.` : `${o.short} g short: the next pour adds it.`);
    if (o.moved) out.push(two ? `${o.moved} s late, later steps moved.` : `${o.moved} s late: the later steps moved with you.`);
    return out.length ? `<div class="sub">${out.join("<br>")}</div>` : "";
  }
  hero_count() { return `<div class="verb">Get ready to pour</div>${BIG("seconds to go", `First: pour to ${this.v.tl.pours[0].to} g`)}`; }
  hero_armed() { if (this.v.timer) return `<div class="verb">Set your scale to 0</div><div class="det">Coffee in, dripper on, scale at 0. Start gives you 5 seconds.</div>`;
    return `<div class="verb">Pour when you're ready</div><div class="det">The clock starts with the water.<br>Hands off the scale until then.</div>${this.v.awake ? "" : `<div class="sub">This browser can't keep the screen on: set Auto-Lock to 5 minutes or Never.</div>`}`; }
  hero_warn() { return `<div class="verb">Tare before you pour</div><div class="det">The scale reads ${this.v.warnG.toFixed(1)} g. That looks like your coffee, added after the tare.</div>`; }
  hero_pour(o) {
    const v = this.v, x = o.item, b = o.band || o.soon, first = !x.i && v.tl.pours.length > 1;
    const detail = b ? `<div class="band">${o.band ? "Now" : `At ${mm(b.at)}`}: ${this.stepText(b)}</div>`
      : o.rolled ? `<div class="det">Includes ${o.rolled} g left from the last pour.</div>` : o.late ? `<div class="det">Normal pace. The later steps move with you.</div>`
      : x.where ? `<div class="det">${esc(cap(x.where))}</div>` : "";
    if (!v.live) return `<div class="verb">${first ? "Bloom" : "Pour"} to ${this.onScale(x.to)} g</div>${BIG("seconds", "Read the grams on the scale's own display.")}${detail}`;
    return `<div class="verb">${first ? "Bloom" : "Pour"}</div>${BIG(`<span class="target">to ${this.onScale(x.to)} g</span>`)}<div class="bar"><i id="bsFill"></i><u id="bsMark"></u></div><div class="rate num" id="bsRate">\u00a0</div>${detail}`;
  }
  hero_stop(o) {
    const v = this.v, x = o.item, nx = v.tl.pours.find((p) => p.i > x.i && p.to > x.to + o.over + 3);
    if (!o.over) return `<div class="verb">Stop pouring</div>${BIG(`${this.onScale(x.to)} g reached`)}`;
    return `<div class="verb">STOP</div>${BIG("g over", o.last || !nx ? (this.overAll() > 15 ? `That was the last pour. Weaker cup, ${this.ratio()}.` : "That was the last pour. No harm done.") : "That's fine. The next pour is smaller.")}`;
  }
  hero_wait(o) { return `<div class="verb">${o.valve === "closed" ? "Let it steep" : "Let it drain"}</div>${BIG("seconds to go", `then ${low(this.stepText(o.item))}`)}${this.note(o)}`; }
  hero_ready(o) { return `<div class="verb">Get ready: ${low(this.stepText(o.item))}</div>${BIG("seconds to go")}${this.note(o)}`; }
  hero_action(o) {
    const x = o.item, cup = this.v.kp.cups[x.n];
    if (x.kind === "water") return `<div class="verb">${cup ? "Add the cup" : x.toC ? `Kettle to ${x.toC} °C` : "Switch to cooler water"}</div>${BIG("seconds left", cup ? `${cup} g into the kettle: about ${x.toC} °C. Lower its hold temperature.` : x.toC ? "" : "The recipe gives no temperature.")}`;
    return `${icon(x.kind, x.to)}<div class="verb">${this.stepText(x)}</div><div class="det">${x.say ? esc(cap(x.say)) : "Now"}</div>`;
  }
  hero_drain() {
    const v = this.v;
    return `<div class="verb">Let it drain</div>${BIG("brew time", `Surface matte, no shine? Tap Bed dry.${v.tl.dryBy ? ` Usually about ${mm(v.tl.dryBy)}.` : ""}`)}${this.overAll() > 15 ? `<div class="sub">${Math.round(this.overAll())} g over: a weaker cup, ${this.ratio()}.</div>` : ""}`;
  }
  hero_lift() { return `${icon("end")}<div class="verb">Lift the dripper off</div><div class="det">Dry at ${mm(this.v.dryAt)}. ${this.v.tl.bypass ? (this.v.timer ? `Add ${this.v.tl.bypass.addG} g of hot water to the server, stir, then tap Finish.` : "Leave the server on the scale.") : this.v.live ? "The recording stops by itself." : "Then tap Finish."}</div>`; }
  hero_bypass() { return `<div class="verb">Water into the server</div>${BIG(`<span class="target">to ${this.v.addG} g</span>`)}<div class="bar"><i id="bsFill"></i></div><div class="det">Hot water from the kettle, then stir. The brew is saved.</div>`; }
  /** Larger text or a small window: drop the timeline first, then the Then row, then the detail lines. Never the instruction. */
  fitText() {
    const h = this.$("bsHero"), box = this.root.firstElementChild; if (!h) return;
    const over = () => h.scrollHeight > h.clientHeight + 1 || box.scrollHeight > this.root.clientHeight + 1;
    for (let k = this.fit; k <= 5; k++) { this.fit = k; this.root.dataset.fit = k; for (let n = 1; n <= 5; n++) this.root.classList.toggle(`f${n}`, n <= k); if (!over()) break; }
  }
}
