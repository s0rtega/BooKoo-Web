// The new app (?ui=new): Brew, Library, Journal and Learn. It draws the screens and nothing else: the scale, the recording,
// the stored brews and the coach are app.js, reached through E. The pouring screen is brewscreen.js, laid over this.
import { smoothed } from "./analysis.js";
import { timelineOf, kettlePlan, tightGaps, mm, stepText } from "./steps.js";
import { suggest, coachedRecipe, recipeOf, atDose, withVariable, editorRows, rowsToRecipe, waterOf, ratio, num, good, beanKind, feedNews, recommend, fitRecipe, beanTraits } from "./plan.js";
import { SENSORY, VARIABLES, parseValues, experimentRows, nextValue, resummarise } from "./brewlog.js";
import { TASTING_STEPS, FLAVOUR_GROUPS, TRAINING } from "./tasting.js";
import { COFFEE_FIELDS, daysOffRoast, restNote, coffeeTitle, coffeeStats } from "./coffees.js";
import { DRIPPERS, onDripper, normalizeRecipe, recipeLink, recipesFromHash } from "./recipes.js";
import { GRINDERS, parseKUltra, kultraDial } from "./grinders.js";
import { DRILLS, practiceStats } from "./practice.js";
import { steadyWeight, doseAdvice } from "./guide.js";
import { backupDue } from "./storage.js";
import { exportFileName, toCsv } from "./protocol.js";
import { drinkById, drinksFor, amounts } from "./drinks.js";

let E, root;
const $ = (q, el = root) => el.querySelector(q), $$ = (q, el = root) => [...el.querySelectorAll(q)];
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const enc = encodeURIComponent, cap = (t) => String(t || "").replace(/^./, (c) => c.toUpperCase()), low = (t) => String(t || "").replace(/^./, (c) => c.toLowerCase());
const I = (d, s = 24, x = "") => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${x}>${d}</svg>`;
const V = { closed: '<path d="M4 4h16l-5 9H9z"/><path d="M6.5 8.5h11" /><path d="M5 17h14" stroke-width="3.4"/>', open: '<path d="M4 4h16l-5 9H9z"/><path d="M4 17h4M16 17h4" stroke-width="3.4"/><path d="M12 15v6"/>' };
const IC = { pour: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>', water: '<path d="M10 4a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>', swirl: '<path d="M20 12a8 8 0 1 1-3-6.200"/><path d="M17 2v4h-4"/>',
  end: '<path d="M12 20V6M6 11l6-6 6 6"/>', bypass: '<path d="M6 9h12v11H6z"/><path d="M12 2v10M9 9l3 3 3-3"/>', scale: '<path d="M4 8h16v11H4z"/><path d="M9 14h6"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', go: '<path d="M9 5l7 7-7 7"/>', gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>', note: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 16h.01"/>',
  brew: '<path d="M4 4h16l-5 8H9z"/><path d="M7 21h10l1-6H6z"/>', lib: '<path d="M5 4h4v16H5zM10 4h4v16h-4zM16 5l4-1 3 15-4 1z" transform="translate(-1.500 0)"/>', jour: '<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 12h6"/>', learn: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 3 9 3 12 0v-5"/>' };
const ico = (k, to, s = 24) => I(k === "valve" ? V[to] : IC[k] || IC.note, s);
const DR = { v60: "V60", switch: "Switch", kalita: "Kalita", alpha: "Alpha" }, dName = (k) => DR[k] || DRIPPERS.find(([x]) => x === k)?.[1] || "Other";

// ------------------------------------------------------------------ what this app remembers for itself
const UI_KEY = "pourover-coach-ui";
const PLAN = ["coffeeId", "dripper", "recipeId", "drink", "from", "doseUser", "keep", "grind", "waterC"];
const S = { coffeeId: null, dripper: "v60", recipeId: null, drink: null, from: null, doseUser: null, keep: false, grind: null, waterC: null, // the next brew; drink: the creative drink it is for
  guest: null, own: null, kalita: "", usualDose: 20, dripperG: {}, skip: [], before: null, feedDone: [] }; // before: the original page's settings, put back after a brew
const M = { filter: { d: "all", q: "", fit: false }, jf: "all", rate: 5, wait: null, timerOnly: false, ed: null, adj: null, og: null, more: false, goId: undefined, bean: null, imp: null, waitUntil: 0 }; // only until a reload
const saveS = () => E.store.set(UI_KEY, JSON.stringify(S));

let hist = null, dirtyIds = new Map(), saveT;
const H = () => (hist ??= E.loadHistory());
const idOf = (b) => b.id || b.date, brewBy = (id) => H().find((b) => idOf(b) === id);
/** Change a stored brew: shown at once, written a moment later (and before anything else reads the store). */
function patch(b, p) { Object.assign(b, p); dirtyIds.set(idOf(b), { ...(dirtyIds.get(idOf(b)) || {}), ...p }); clearTimeout(saveT); saveT = setTimeout(flush, 600); }
function flush() { clearTimeout(saveT); const all = [...dirtyIds]; dirtyIds = new Map(); for (const [id, p] of all) E.updateHistory(id, p); }

const coffees = () => E.loadCoffees(), recipes = () => E.loadRecipes();
const coffee = (id = S.coffeeId) => coffees().find((c) => c.id === id) || null;
const recipe = (id) => recipes().find((r) => r.id === id) || null;
const live = () => !!(E.state.rec && E.state.screenTl);
const linked = () => !!E.state.link;
const hasBt = () => "bluetooth" in navigator;
const isDemo = () => E.state.link?.name === "Demo scale";
const mineK = () => (E.$("grinder").value || "kultra") === "kultra", grinderName = () => (mineK() ? "K-Ultra" : "My grinder");
/** A typed grind that makes sense on the K-Ultra (7.6). Another grinder's "24 clicks" doesn't, and belongs to a guest brew. */
const kuBad = (t) => mineK() && !!String(t).trim() && !(parseKUltra(String(t).replace(",", ".")) >= 3 && parseKUltra(String(t).replace(",", ".")) <= 14);
const grindOfBrew = (b) => (b ? E.grindValue(b.taste?.grind || b.setup?.grind || "") : "");
const waterOfBrew = (b) => b.taste?.waterC || b.setup?.waterC || null;
/** A coffee's name for the start screen: no second language in brackets, no country in front, no process behind (the line below has it), no shouting. */
const tidyName = (c) => { const s = String(c?.name || ""), low_ = (x) => String(x || "").trim().toLowerCase(); let t = s.replace(/\s*[（(][^()（）]*[\u3400-\u9fff][^()（）]*[)）]\s*$/, "").trim() || s;
  const co = low_(c?.country), pr = low_(c?.process); if (co && low_(t).startsWith(co + " ") && t.split(/\s+/).length > 2) t = t.slice(co.length).trim(); if (pr && low_(t).endsWith(" " + pr) && t.split(/\s+/).length > 2) t = t.slice(0, -pr.length).trim();
  return /[a-z]/.test(t) ? t : t.replace(/[A-Z]{3,}/g, (w) => w[0] + w.slice(1).toLowerCase()); };
const cName = (b) => b.guest ? b.guest.coffee || "Guest brew" : tidyName(coffee(b.coffeeId)) || b.taste?.coffee || b.name || "No coffee noted";
const dryS = (b) => b.dryAt ?? (b.summary?.totalTime ? b.summary.totalTime.split(":").reduce((a, x) => a * 60 + +x, 0) : null);

// ------------------------------------------------------------------ new recipes, published with the app
let feed = [];
const news = () => { const n = feedNews(feed, recipes(), S.feedDone); if (n.have.length) { S.feedDone = [...S.feedDone, ...n.have]; saveS(); } return n.fresh; };
async function loadFeed() {
  try {
    const res = await fetch("recipes.json", { cache: "no-cache" }); if (!res.ok) return;
    feed = (await res.json()).recipes.flatMap((r) => { try { return [{ ...normalizeRecipe(r), id: null, key: String(r.key || "") }]; } catch { return []; } });
    if (["brew", "library", "newrecipes"].includes(route()[0]) && !sheetName && !E.screen.open && document.activeElement?.tagName !== "INPUT") render(true);
  } catch { /* offline: next time */ }
}
const newsLine = (n) => `${n} new recipe${n > 1 ? "s" : ""}`;

// ------------------------------------------------------------------ the next brew
const clearAdj = () => Object.assign(S, { grind: null, waterC: null, doseUser: null, keep: false });
const pick = (o) => { if (!S.guest) clearAdj(); Object.assign(S, { recipeId: null, drink: null, from: null }, o); saveS(); };
const lastDripper = (cid) => { const d = H().find((b) => b.coffeeId === cid && good(b))?.dripper; return DR[d] ? d : S.dripper; };
/** The drippers for a coffee, best first. The ones switched off in My gear are left out. */
const best4 = (cid = S.coffeeId) => recommend({ coffee: coffee(cid), history: H(), drippers: Object.keys(DR).filter((d) => !S.skip.includes(d)), kindOf: (b) => beanKind(coffee(b.coffeeId)), hasFit: (d) => !!fitRecipe(coffee(cid), d, recipes(), { kalita: S.kalita, published: feed }) });
/** Choosing a coffee: the dripper you last used with it, or the best match when it's new. */
const startDripper = (cid) => (H().some((b) => b.coffeeId === cid && good(b)) ? lastDripper(cid) : best4(cid)[0]?.dripper || S.dripper);
const shortName = (r) => r.name.replace(/^(Switch|Kalita \d*|V60 01 \/ Alpha|V60): ?/, "");
const sug = (cid = S.coffeeId, d = S.dripper) => suggest({ coffee: coffee(cid), dripper: d, recipes: recipes(), history: H(), exp: S.guest ? null : E.state.exp, expValue: E.state.expValue, kalita: S.kalita, published: feed, from: cid === S.coffeeId ? S.from : null, grindOf: grindOfBrew });
const unit = (x) => (VARIABLES[x.variable]?.unit ? ` ${VARIABLES[x.variable].unit}` : "");
/** r: the recipe chosen; br: the same recipe with this brew's dose, kettle and changes. */
function current() {
  const s = sug(), own_ = S.recipeId ? recipe(S.recipeId) : null, own = own_ && (own_.id === s.fit?.id ? s.fit : onDripper(own_, S.dripper) ? { ...own_, dripper: S.dripper } : own_), r = own || s.r;
  const x = !S.drink && s.kind === "exp" && (!own || own.id === s.r.id) ? E.state.exp : null, key = x?.variable, val = E.state.expValue, useS = !own || !!x;
  const last = own && !S.guest && H().find((b) => b.recipeId === own.id && b.coffeeId === S.coffeeId && (S.drink ? b.creative?.id === S.drink : good(b)));
  const g = E.grinderFor(r, coffee());
  const dose = S.doseUser || (x && (key === "dose" ? num(val) : s.dose)) || (useS && s.dose) || r.doseG || S.usualDose;
  const dg = S.drink && !S.guest ? drinkGrind(drink()) : null; let grind = null, est = false;
  if (S.guest) grind = S.guest.set || null;
  else if (S.grind) grind = S.grind;
  else if (key === "grind") grind = String(val);
  else if (useS && s.grind) grind = E.grindValue(s.grind) || s.grind;
  else if (last && grindOfBrew(last)) grind = grindOfBrew(last);
  else if (dg) { grind = dg.set; est = true; }
  else if (g) { grind = g.setting; est = !g.exact; }
  else grind = r.grind || null;
  const waterC = S.waterC || (key === "waterC" ? num(val) : null) || (useS && s.waterC) || r.waterC || 93;
  const br = { ...withVariable(atDose(r, dose, S.keep), key, val), waterC };
  return { r, br, s, x, own: !!own && own.id !== s.r.id, dose, grind, est, why: (dg && grind === dg.set ? dg.why : g?.why) || "", waterC };
}
/** Anything else that differs from the experiment's fixed set-up: then the brew can't be compared. */
function expOff(k) {
  const x = k.x, b = x?.base; if (!b) return ""; const out = [];
  if (x.variable !== "grind" && b.grind && String(k.grind) !== String(b.grind)) out.push(`grind ${b.grind} → ${k.grind}`);
  if (x.variable !== "waterC" && b.waterC && k.waterC !== b.waterC) out.push(`kettle ${b.waterC} → ${k.waterC} °C`);
  if (x.variable !== "dose" && b.dose && Math.abs(k.dose - b.dose) > 0.3) out.push(`coffee ${b.dose} → ${k.dose} g`);
  return out.join(", ");
}
/** The creative drink the next brew is for, and its amounts at this brew's dose. */
const drink = () => drinkById(S.drink);
const drinkAt = (d, dose) => (text) => e(amounts(text, dose / d.doseG));
const baseOf = (d) => recipes().find((r) => r.name === d.baseName && r.dripper === d.dripper) || feed.find((r) => r.key === d.base) || null;
const drinkNeeds = (d, say) => d.need.map((x) => low(say(x))).join(", ");
/** A K-Ultra start for a drink from your own last grind: this coffee first, then this dripper. Iced bases go 3 clicks finer. */
function drinkGrind(d) {
  if (!mineK()) return null; const ok = H().filter((b) => good(b) && parseKUltra(grindOfBrew(b)) != null);
  const b = ok.find((x) => x.coffeeId && x.coffeeId === S.coffeeId) || ok.find((x) => (x.dripper || "v60") === d.dripper); if (!b) return null;
  const was = parseKUltra(grindOfBrew(b)); return { set: (was - (d.hot ? 0 : 0.3)).toFixed(1), why: `from your last ${was.toFixed(1)}${d.hot ? "" : ", 3 clicks finer because the brew is short"}` };
}
function adjusted() {
  const k = current(), keep = Object.fromEntries(PLAN.map((q) => [q, S[q]])); clearAdj(); const b = current(); Object.assign(S, keep);
  return { on: Math.abs(k.dose - b.dose) > 0.05 || S.keep || k.waterC !== b.waterC || String(k.grind) !== String(b.grind), b };
}
const startGuest = (g) => { S.own ||= Object.fromEntries(PLAN.map((k) => [k, S[k]])); S.guest = g; };
const endGuest = () => { if (!S.guest) return; const o = S.own; S.guest = null; S.own = null; Object.assign(S, o || {}); if (S.coffeeId && !coffee()) S.coffeeId = null; saveS(); };

// ------------------------------------------------------------------ handing a brew to the engine, and getting it back
const FIELDS = ["plan", "dose", "targetRate", "name", "dripperG"];
function begin() {
  const k = current(), r = k.br, st = E.state, c = S.guest ? null : coffee(), d = drink();
  S.before ??= { f: Object.fromEntries(FIELDS.map((f) => [f, E.$(f).value])), dripper: E.$("dripper").value, coffeeId: E.$("coffeeSel").value, recipeId: st.recipeId, cues: st.cues };
  saveS();
  E.$("plan").value = r.plan; E.$("dose").value = k.dose; E.$("targetRate").value = r.pourRateGs || ""; E.$("dripper").value = r.dripper || S.dripper;
  E.$("name").value = c ? coffeeTitle(c) : S.guest?.coffee || ""; E.$("dripperG").value = S.guest ? "" : S.dripperG[S.dripper] || "";
  E.renderCoffeeSelect(c?.id || ""); E.$("coffeeSel").value = c?.id || "";
  st.cues = [...(r.cues || [])]; st.recipeId = r.id || null; st.brewR = r; st.timer = !linked() && M.timerOnly;
  const lib = recipe(r.id), off = expOff(k), changed = !lib || lib.plan !== r.plan;
  st.extra = { guest: S.guest && { ...S.guest }, creative: d && { id: d.id, name: d.name, scale: Math.round(k.dose / d.doseG * 100) / 100, mix: [...(d.server || []), ...(d.filter ? [d.filter] : []), ...d.mix].map((x) => amounts(x, k.dose / d.doseG)) }, experiment: k.x && E.state.expValue != null ? { id: k.x.id, variable: k.x.variable, value: E.state.expValue, ...(off ? { off } : {}) } : null,
    setup: { grind: k.grind || "", waterC: k.waterC, recipeName: k.r.name, ...(changed && r.cues?.length ? { cues: r.cues } : {}) } };
  history.replaceState(null, "", "#/brew"); render(true); // what Back and "Look around" land on
  E.startBrew();
}
/** The original page gets its own settings back, so nothing brewed here changes what is loaded there. */
function putBack() {
  const o = S.before; E.state.brewR = null; E.state.extra = null; if (!o) return;
  for (const f of FIELDS) E.$(f).value = o.f[f]; E.$("dripper").value = o.dripper; E.renderCoffeeSelect(o.coffeeId); E.$("coffeeSel").value = o.coffeeId;
  E.state.recipeId = o.recipeId; E.state.cues = o.cues || []; S.before = null; E.saveSettings(); saveS();
}
const hooks = {
  /** A brew ended. id: its place in the journal, or null when there was nothing to keep. shown: was the pouring screen up? */
  saved(id, shown) {
    hist = null; putBack();
    if (id) { const b = brewBy(id); if (S.guest && b?.guest) endGuest(); else { clearAdj(); if (b && !b.guest) { S.recipeId = null; S.drink = null; } S.from = null; } saveS(); M.og = null; M.more = false; }
    M.goId = id; if (!shown) { M.goId = undefined; if (id) toast("Brew saved."); render(true); } else hooks.settle();
  },
  /** Called whenever the pouring screen may have closed: go to the new brew once it has. */
  settle() {
    if (M.goId === undefined || E.screen.open || E.state.leaving) return;
    const id = M.goId; M.goId = undefined; if (id) go(`brewed/${enc(id)}/taste`, true); else render(true);
  },
  data() { hist = null; },
  changed() { if (!linked()) M.weighing = false; if (E.screen.open || route()[0] === "drill") return; if (sheetName?.[0] === "scale") openSheet("scale"); render(true); },
  status(t) { M.status = t; const el = $("#scaleSay"); if (el) el.textContent = t; if (/^(Could not|No scale|Storage full|The scale didn't|Scale battery|Scale disconnected)/.test(t) && !E.screen.open) toast(t); },
  imported() { go("import"); render(); },
};

// ------------------------------------------------------------------ navigation
const route = () => { const h = location.hash; return (h.startsWith("#/") ? h.slice(2) : "brew").split("/").map((x) => { try { return decodeURIComponent(x); } catch { return x; } }); };
const go = (r, replace) => { closeSheet(); const h = "#/" + r; if (location.hash === h) return render(); replace ? location.replace(h) : (location.hash = h); };
const TABS = [["brew", "Brew", "brew"], ["library", "Library", "lib"], ["journal", "Journal", "jour"], ["learn", "Learn", "learn"]];
const TAB_OF = { brew: "brew", library: "library", coffee: "library", coffeeedit: "library", recipe: "library", recipeedit: "library", import: "library", newrecipes: "library", drink: "library", journal: "journal", brewed: "journal", experiment: "journal", learn: "learn", practice: "learn", school: "learn", howto: "learn" };
const top_ = (h, back, extra = "") => `<div class="top">${back ? `<a class="icon back" href="#/${back}" ${/^(setup|guided)/.test(back) ? "data-replace" : ""} aria-label="Back">${I(IC.back)}</a>` : ""}<h1 tabindex="-1">${h}</h1>${extra}</div>`;
const li = (href, b, s, r = "", pre = "") => `<a class="li" style="color:inherit;text-decoration:none" href="#/${href}">${pre}<span class="g"><b>${b}</b>${s ? `<span class="s">${s}</span>` : ""}</span>${r ? `<span class="r">${r}</span>` : ""}${I(IC.go, 20)}</a>`;
const act = (a, b, s, r = "") => `<button class="li" data-act="${e(a)}"><span class="g"><b>${b}</b>${s ? `<span class="s">${s}</span>` : ""}</span>${r}</button>`;
const togRow = (k, on, b, s) => `<button class="tog" role="switch" aria-checked="${!!on}" data-act="tog|${k}"><span class="g"><b>${b}</b>${s ? `<span class="s">${s}</span>` : ""}</span><i></i></button>`;
const cta = (h) => `<div class="cta"><div>${h}</div></div>`;
let toastT; const toast = (m) => { $("#toast").textContent = m; clearTimeout(toastT); toastT = setTimeout(() => ($("#toast").textContent = ""), 4200); };
/** Pieces of the original page shown here for a while (the camera, the finished video): lent out, then put back. */
const lent = [];
function lend(id, host) { const el = E.$(id); if (!el || !host) return; if (!el.isConnected || !root.contains(el)) lent.push([el, el.parentNode, el.nextSibling]); host.append(el); }
function giveBack() { while (lent.length) { const [el, p, n] = lent.pop(); p.insertBefore(el, n?.parentNode === p ? n : null); } }

function render(keep) {
  const [r, a, b] = route(), app = $("#app"), y = scrollY, flow = ["setup", "guided", "brewed", "drill", "recipe", "drink", "recipeedit", "coffeeedit"].includes(r);
  if (history.state?.brew && !E.state.screenTl) history.replaceState(null, "");
  if (r === "setup" && (E.state.rec || E.state.armed) && !E.screen.open) { E.openScreen(); return; }
  if (r !== "recipeedit") M.ed = null; if (r !== "coffeeedit") M.bean = null;
  if (r !== "setup" && M.weighing) { M.weighing = false; E.endWeigh(); }
  if (r !== "drill" && E.state.practice) E.finishPractice(true);
  clearInterval(M.iv); giveBack();
  app.className = flow ? "flow" : r === "brew" || !SCREENS[r] ? "home" : "";
  app.innerHTML = (SCREENS[r] || SCREENS.brew)(a, b);
  $("#tabs").hidden = flow; $("#tabs").innerHTML = flow ? "" : `<div>${TABS.map(([k, n, i]) => `<a href="#/${k}" ${TAB_OF[r] === k ? 'aria-current="page"' : ""}>${I(IC[i])}${n}${k === "library" && news().length ? `<i class="dot"></i><span class="vh">, ${newsLine(news().length)}</span>` : ""}</a>`).join("")}</div>`;
  AFTER[r]?.(a, b);
  if (keep) scrollTo(0, y); else { scrollTo(0, 0); $("h1", app)?.focus({ preventScroll: true }); }
}

// ------------------------------------------------------------------ shared pieces
const lnk = (href, text, cls = "") => `<a class="btn ${cls}" style="${cls.includes("pri") ? "" : "color:inherit;"}text-decoration:none" href="#/${href}">${text}</a>`;
function stepList(r) {
  const t = timelineOf(r), kp = t.pours.length ? kettlePlan(t) : { cups: {} }, rows = [], sm = (x) => `<span class="small muted">${x}</span>`;
  if (t.start.valve) rows.push(`<li class="valve"><span class="t">First</span>${ico("valve", t.start.valve)}<span><b>Valve ${t.start.valve.toUpperCase()}</b></span></li>`);
  for (const x of t.items) rows.push(`<li class="${x.kind}"><span class="t">${mm(x.at)}</span>${ico(x.kind, x.to)}<span><b>${stepText(x)}</b>${x.kind === "pour" ? sm(`${x.soft && !x.i ? "in about 10 s" : `by ${mm(x.end)}`}${x.where ? ` · ${e(x.where)}` : ""}`)
    : x.kind === "water" && kp.cups[x.n] ? sm(`add ${kp.cups[x.n]} g room-temperature water, weighed at set-up`) : x.kind === "water" && !x.toC ? sm("the recipe gives no temperature") : x.say ? sm(e(x.say)) : ""}</span></li>`);
  rows.push(`<li><span class="t">${t.dryBy ? "~" + mm(t.dryBy) : "End"}</span>${ico("end")}<span><b>Bed dry, lift the dripper off</b></span></li>`);
  if (t.bypass) rows.push(`<li class="pour"><span class="t">After</span>${ico("bypass")}<span><b>Add ${t.bypass.addG} g water to the server</b>${sm("then stir")}</span></li>`);
  return `<ol class="steps">${rows.join("")}</ol>`;
}
const badge = (r) => { const t = timelineOf(r); return [t.items.some((x) => x.kind === "valve") && "valve", t.items.some((x) => x.kind === "water") && "two temperatures", t.bypass && "bypass"].filter(Boolean).join(", "); };
const recipeSub = (r) => [r.doseG ? `${r.doseG} g → ${waterOf(r)} g` : `${waterOf(r)} g water`, r.waterC && `${r.waterC} °C`, badge(r)].filter(Boolean).join(" · ");
const first = (t) => { const s = String(t || "").replace(/^Adapted from.*?\n/, "").match(/^.*?[.!?](?=\s|$)/s)?.[0] || String(t || ""); return s.length > 170 ? s.slice(0, 167) + "…" : s; };
const shortGrind = (g) => (!g ? "–" : String(g).length <= 9 ? g : "see set-up");
const facts = (rows) => `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
const beanSub = (c) => [c.process, daysOffRoast(c.roastDate) != null ? `${daysOffRoast(c.roastDate)} days off roast` : "roast date not set"].filter(Boolean).join(" · ");
const bag = (c) => (c?.photo ? `<img class="photo" src="${e(c.photo)}" alt="">` : `<span class="bag" aria-hidden="true">${e((c?.name || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase())}</span>`);
const scaleBtn = () => !linked() ? `<button class="icon" data-act="sheet|scale" aria-label="Connect the scale">${I(IC.scale)}</button>` : `<button class="btn" style="min-height:48px;padding:6px 14px;font-size:0.9rem" data-act="sheet|scale">${I(IC.scale, 22)}${isDemo() ? "Demo" : `${E.state.live.battery ?? "–"} %`}<span class="vh"> scale</span></button>`;
const tags = (b) => [b.guest && "Guest", b.creative && e(b.creative.name), b.early != null && `Stopped at ${mm(b.early)}`, b.timer && "Timer only", b.gaps?.length && "Scale dropped out"].filter(Boolean).join(" · ");
const brewRow = (b) => li(`brewed/${enc(idOf(b))}/${b.coaching ? "coach" : "taste"}`, e(cName(b)), `${e(recipeOf(b, recipes()).name)}<br>${new Date(b.date).toLocaleDateString([], { day: "numeric", month: "short" })} · ${dName(b.dripper || "v60")}${b.guest?.set || grindOfBrew(b) ? ` · grind ${e(b.guest?.set || grindOfBrew(b))}` : ""}${tags(b) ? ` · <b style="display:inline">${tags(b)}</b>` : ""}${b.coaching?.oneChange?.change ? `<br>Next: ${e(b.coaching.oneChange.change)}` : ""}`, b.taste?.rating ? `${b.taste.rating}/10` : "Not rated");
/** The coffee dose at another weight: the water follows, or stays. */
function doseLine(r, d, keep, a) {
  if (!(d >= 5 && d <= 60)) return `<p class="small">Coffee from 5 to 60 g.</p>`; const sw = waterOf(atDose(r, d)), kw = waterOf(r);
  return `<p class="num" style="font-size:1.125rem;font-weight:700">${d} g → ${keep ? kw : sw} g, ${ratio(keep ? kw : sw, d)}</p>${sw === kw ? "" : `<button type="button" class="btn" style="justify-self:start" data-act="${a}">${keep ? `Scale the water instead: ${sw} g (${ratio(sw, d)})` : `Keep ${kw} g (${ratio(kw, d)})`}</button>`}`;
}

// ------------------------------------------------------------------ screens
const SCREENS = {
  brew() {
    const c = coffee(), k = current(), r = k.r, br = k.br, off = expOff(k), on = live(), adj = S.guest ? {} : adjusted(), h = H(), kind = k.s.kind, dk = drink();
    const unr = h[0] && !h[0].taste?.rating && Date.now() - Date.parse(h[0].date) < 864e5 ? h[0] : null;
    const head = dk ? "Creative drink" : S.guest ? "" : k.own ? "Your pick" : { exp: "Your experiment", coach: "One change from your coach", last: "Last used with this coffee", bean: `Matched to ${beanKind(c)} coffee`, usual: c ? "A safe start on this dripper" : "Your usual start" }[kind];
    const lastB = k.s.from, body = dk ? `<p class="small">${e(dk.line)} You need: ${drinkNeeds(dk, drinkAt(dk, k.dose))}.</p>${dk.first ? `<p class="change"><b>First:</b> ${drinkAt(dk, k.dose)(dk.first[0])}</p>` : ""}` : !k.own && kind === "coach" && !S.guest ? `<p class="change"><b>${e(k.s.why)}</b></p>` : k.x ? `<p class="change"><b>This brew tests ${e((VARIABLES[k.x.variable]?.label || "").toLowerCase())} ${e(E.state.expValue)}${unit(k.x)}</b></p>`
      : !k.own && kind === "last" && !S.guest ? `<p class="small">${lastB.taste?.rating ? `You gave it ${lastB.taste.rating}/10. <a class="il" href="#/brewed/${enc(idOf(lastB))}/coach">Get coaching</a> for one change to try.` : `<a class="il" href="#/brewed/${enc(idOf(lastB))}/taste">Rate that cup</a> and the coach picks the next change.`}</p>` : r.notes ? `<p class="small">${e(first(r.notes))}</p>` : "";
    const other = !adj.on && !S.guest && !k.x && Math.abs(S.usualDose - k.dose) >= 0.5 && !(S.dripper === "alpha" && S.usualDose > 18) ? S.usualDose : null;
    const top = !S.guest && !k.x && !dk && c ? best4()[0] : null; const best = top?.dripper === S.dripper;
    const kal = S.dripper === "kalita" && r.name.match(/Kalita (1[58]5)/)?.[1];
    return `${top_("Next brew", null, scaleBtn() + `<a class="icon" href="#/settings" aria-label="Settings">${I(IC.gear)}</a>`)}
    ${!hasBt() && !linked() ? `<div class="note" style="margin-bottom:12px"><span><b>This browser can't reach the scale.</b> You can still brew with the timer and any scale. For the full guide on iPhone, open this page in Bluefy. Your recipes and brews live in the browser you saved them in.</span><button class="btn" data-act="copyurl">Copy link for Bluefy</button></div>` : ""}
    ${S.guest ? `<div class="note" style="margin-bottom:12px"><span><b style="font-size:1.125rem">Guest brew</b><br>${e(S.guest.coffee ? S.guest.coffee + ". " : "")}Not counted in your results or your coach's next change.</span><button class="btn" data-act="endguest">End guest brew</button></div>` : ""}
    ${unr ? `<div class="note" style="margin-bottom:12px"><span><b>Not rated yet:</b> ${e(cName(unr))}, ${new Date(unr.date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</span>${lnk(`brewed/${enc(idOf(unr))}/taste`, "Rate it")}</div>` : ""}
    <button class="pick" data-act="sheet|coffee">${bag(S.guest ? { name: S.guest.coffee || "Guest" } : c)}<span class="g"><b>${e(S.guest ? S.guest.coffee || "Their coffee" : tidyName(c) || (coffees().length ? "Choose your coffee" : "Add your coffee"))}</b><span class="muted small">${e(S.guest ? "Guest brew" : c ? beanSub(c) : "So the app can suggest a recipe and remember what worked")}</span></span><span class="link">Change</span></button>
    <div class="seg" role="group" aria-label="Dripper" style="margin:10px 0 14px">${Object.entries({ ...DR, ...(DR[S.dripper] ? {} : { [S.dripper]: dName(S.dripper) }) }).map(([d, n]) => `<button data-act="dripper|${d}" aria-pressed="${S.dripper === d}">${n}</button>`).join("")}</div>
    ${top && !best ? `<p class="small" style="margin:-6px 0 8px">Best match for this coffee: <button class="link" data-act="dripper|${top.dripper}">${DR[top.dripper]}</button></p>` : ""}
    <section class="card stack" aria-label="Recipe"><div>${head ? `<p class="small muted">${best && kind === "bean" && !k.own ? "Best match for this coffee" : head}</p>` : ""}<h2>${e(dk ? dk.name : r.name)}</h2></div>${best && kind === "bean" && !k.own ? `<p class="small">${e(top.why)}</p>` : body}
      ${kal && !S.kalita ? `<p class="small"><b>For the ${kal} size.</b> <a class="il" href="#/settings/gear">Tell the app which Kalita you have</a></p>` : kal && kal !== S.kalita ? `<p class="small"><b>Written for the ${kal}</b>, and yours is the ${S.kalita}.</p>` : ""}
      ${facts([["Coffee", `${k.dose} g`], ["Water", `${waterOf(br)} g`], ["Kettle", `${k.waterC} °C`], [`Grind${k.est ? " (est.)" : ""}`, e(shortGrind(k.grind))]])}
      ${off ? `<p class="small"><b>Something else changed too:</b> ${e(off)}. This brew won't count in the experiment.</p>` : ""}
      ${k.x && !k.x.base ? `<p class="small muted">Keep everything else the same as last time.</p>` : ""}
      ${!badge(br) && r.dripper === "switch" && kind === "coach" && !k.own ? `<p class="small muted">The coach's plan doesn't say when to move the valve. Check it in Steps.</p>` : ""}
      ${adj.on ? `<button class="btn" data-act="undoadj">Undo changes: back to ${adj.b.dose} g, ${adj.b.waterC} °C${adj.b.grind && String(adj.b.grind).length < 9 ? `, grind ${e(adj.b.grind)}` : ""}</button>` : other ? `<button class="link" style="justify-self:start" data-act="setdose|${other}">Use your usual ${other} g → ${waterOf(atDose(r, other))} g water</button>` : ""}
      ${!k.own && k.s.fit && k.s.fit.name !== r.name && kind === "last" && !S.guest ? `<button class="btn" data-act="${k.s.fit.id ? `userecipe|${e(k.s.fit.id)}` : `fituse|${e(k.s.fit.key)}`}">Or try the match for ${beanKind(c)}: ${e(shortName(k.s.fit))}</button>` : ""}
      ${!k.own && kind === "bean" && !r.id && r.key ? `<p class="small muted">Not in your library yet. <button class="link" style="min-height:44px;margin:-12px 0" data-act="newadd|${e(r.key)}">Save it</button></p>` : ""}
      ${dk ? `<div class="rowb">${lnk(`drink/${dk.id}`, "How to make it")}<button class="btn" data-act="nodrink">Plain coffee instead</button></div>` : ""}<div class="tri"><button class="btn" data-act="sheet|recipe">Recipes</button>${lnk("steps", "Steps")}<button class="btn" data-act="sheet|adjust">Adjust</button></div></section>
    ${k.x ? `<p class="small" style="margin:12px 0"><a class="il" href="#/experiment">Experiment results so far</a></p>` : ""}
    <div class="cta home"><div>${on || E.state.armed ? `<button class="btn pri big" data-act="return">Return to your brew</button>` : linked() ? `<button class="btn pri big" data-act="setup">Set up this brew</button>` : hasBt() ? `<button class="btn pri" data-act="connectsetup">Connect and set up</button><button class="btn" data-act="timer">Timer only</button>` : `<button class="btn pri big" data-act="timer">Set up, timer only</button>`}</div></div>`;
  },
  steps() { const k = current(), r = k.br, tight = tightGaps(timelineOf(r), k.dose);
    return `${top_(e(k.r.name), "brew")}<div class="stack">${facts([["Coffee", `${k.dose} g`], ["Water", `${waterOf(r)} g`], ["Kettle", `${k.waterC} °C`], ["Grind", e(shortGrind(k.grind))]])}${Math.abs(k.dose - (k.r.doseG || k.dose)) > 0.05 ? `<p class="small"><b>For this brew:</b> ${k.dose} g instead of ${k.r.doseG} g. The saved recipe is unchanged.</p>` : ""}${tight.length ? `<div class="note"><b>Tight timing</b>${tight.map((x) => `<span>${e(x)}</span>`).join("")}</div>` : ""}${stepList(r)}${r.notes ? `<p>${e(r.notes)}</p>` : ""}${k.r.id ? lnk(`recipe/${enc(k.r.id)}`, "Open in the library") : ""}</div>`; },
  setup(n = "1") {
    const k = current(), r = k.br, t = timelineOf(r), i = Math.min(3, Math.max(1, +n || 1)), on = linked(), kp = kettlePlan(t, k.waterC), wa = t.items.find((x) => x.kind === "water"), cups = t.items.filter((x) => kp.cups[x.n]), tight = tightGaps(t, k.dose), dk = drink(), say = dk && drinkAt(dk, k.dose);
    const head = `${top_(["Weigh the coffee", "Grind and heat", "Build the stack"][i - 1], i > 1 ? `setup/${i - 1}` : "brew")}<div class="prog" style="margin:-6px 0 20px" role="img" aria-label="Set-up ${i} of 3">${[1, 2, 3].map((q) => `<i class="${q <= i ? "on" : ""}"></i>`).join("")}</div>`;
    if (i === 1) return head + (on ? `<div class="stack"><p>Empty cup on the scale, <b>tap Tare</b>, then add the beans.</p><div style="padding:16px 0 0"><div class="dose" id="wg">0.0<small> g</small></div><p id="wadv" style="font-size:1.238rem;font-weight:650;margin-top:8px;min-height:62px">Add the beans.</p></div>
        <div id="wscale" class="stack" style="min-height:92px;align-content:start"></div><div class="rowb"><button class="btn" data-act="retare">Tare</button><button class="btn" data-act="sheet|adjust">Change target</button></div></div>${cta(`<button class="btn pri big" id="wuse" data-act="usedose">Skip, I weighed ${k.dose} g</button>`)}`
      : `<div class="stack"><p style="font-size:1.238rem">Weigh <b>${k.dose} g</b> on any scale.</p><p>That makes ${k.dose} g → ${waterOf(r)} g water, ${ratio(waterOf(r), k.dose)}.</p><button class="btn" data-act="sheet|adjust">I have a different amount</button></div>${cta(`<button class="btn pri big" data-go="setup/2" data-replace>Done</button>`)}`);
    if (i === 2) { const g = String(k.grind || ""), isNum = !S.guest && mineK() && parseKUltra(g) != null;
      return `${head}${dk ? `<div class="note" style="margin-bottom:6px"><b>For the ${e(low(dk.name))}</b>${dk.first ? dk.first.map((x) => `<span>${say(x)}</span>`).join("") : `<span>Get ready: ${drinkNeeds(dk, say)}.</span>`}</div>` : ""}${tight.length ? `<div class="note" style="margin-bottom:6px"><b>Tight timing in this recipe</b>${tight.map((x) => `<span>${e(x)}</span>`).join("")}</div>` : ""}<div><div class="dial"><span class="muted">${e(S.guest ? S.guest.grinder || "Their grinder" : grinderName())}${k.est ? ", an estimate" : ""}</span><span class="v" ${g.length > 5 || !g ? 'style="font-size:1.575rem"' : ""}>${e(g || cap(k.r.grind) || "Medium")}</span><span>${isNum ? `${cap(kultraDial(parseKUltra(g)))}. ` : ""}${S.guest && !S.guest.set ? "Set it by eye to match." : k.est ? e(cap(k.why)) + "." : ""}</span></div>
        <div class="dial"><span class="muted">Kettle</span><span class="v">${k.waterC} °C</span><span>${cups.length ? `<b>Rinse the paper first, then fill the kettle to ${kp.fill} g on the scale.</b> The cooling only works from that amount.` : dk?.kettle ? `<b>${say(dk.kettle)}</b> You need ${waterOf(r)} g.` : `Heat at least <b>${kp.fill} g</b>, with 100 g to rinse`}</span></div>
        ${cups.map((w) => `<div class="dial"><span class="muted">Cooling cup</span><span class="v">${kp.cups[w.n]} g</span><span>Put ${kp.cups[w.n]} g of room-temperature water in a cup now. At ${mm(w.at)} it goes in the kettle, to reach about ${w.toC} °C. Then lower or switch off the kettle's hold temperature, or it heats back up.</span></div>`).join("") || (wa ? `<div class="dial"><span class="muted">Later, at ${mm(wa.at)}</span><span class="v">${wa.toC ? wa.toC + " °C" : "Cooler"}</span><span>${wa.toC > k.waterC ? "Turn the kettle up then." : wa.toC ? "Have the second water ready." : "The recipe gives no temperature for this water, only “cooler”."}</span></div>` : "")}
        ${t.bypass ? `<div class="dial"><span class="muted">At the end</span><span class="v">+${t.bypass.addG} g</span><span>Hot water straight into the server. Keep it in the kettle.</span></div>` : ""}</div>${cta(`<button class="btn pri big" data-go="setup/3" data-replace>Ground and heating</button>`)}`; }
    return `${head}<ol class="how" style="font-size:1.069rem">${cups.length ? "<li>Rinsed paper in, rinse water poured away.</li>" : "<li>Rinse the paper, pour the rinse water away.</li>"}${t.start.valve ? `<li><b>Valve ${t.start.valve.toUpperCase()}.</b> <span style="display:inline-block;vertical-align:-6px">${ico("valve", t.start.valve, 30)}</span></li>` : ""}${(dk?.server || []).map((x) => `<li><b>${say(x)}</b></li>`).join("")}<li>Server on the scale, dripper on top${dk?.filter ? `.</li><li><b>${say(dk.filter)}</b></li>` : ", <b>coffee in</b>, bed level.</li>"}${cups.length ? `<li>Cooling cup next to the kettle.</li>` : ""}<li>Phone behind the scale, screen towards you.</li><li>${on ? "Hands off the scale, then tap Ready." : "Set your own scale to 0."}</li></ol>
      <div style="margin-top:20px;border-top:1px solid var(--line)">${togRow("tones", E.$("tones").checked, "Tones", "Beeps for pour, stop and valve")}${togRow("video", E.$("camOn").checked, "Record video", "Front camera, starts when you tap Ready, 6 minutes at most")}</div><div id="camHost" class="borrow" style="margin-top:12px"></div>
      ${"wakeLock" in navigator ? "" : `<p class="small muted" style="margin-top:12px">Set Auto-Lock to 5 minutes or Never: this browser can't keep the screen on.</p>`}${cta(`<button class="btn pri big" data-act="ready">${on ? "Ready: tare and wait for water" : "Ready"}</button>`)}`;
  },
  brewed(id, tab = "taste") {
    const b = brewBy(id); if (!b) return `${top_("Brew", "journal")}<p>This brew isn't in the journal any more.</p>`;
    return `${top_(e(cName(b)), "journal")}<p class="muted" style="margin:-10px 0 12px">${new Date(b.date).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · ${dName(b.dripper || "v60")} · ${e(recipeOf(b, recipes()).name)}${b.guest ? " · guest brew" : ""}</p>
      <div class="seg" style="margin-bottom:18px">${[["taste", "Taste"], ["coach", "Coach"], ["data", "Data"]].map(([k, n]) => `<a href="#/brewed/${enc(id)}/${k}" data-replace ${k === tab ? 'aria-current="page"' : ""}>${n}</a>`).join("")}</div>${(({ coach: coachView, data: dataView })[tab] || tasteView)(b)}`;
  },
  guided(id, n = "0") {
    const b = brewBy(id), i = Math.min(TASTING_STEPS.length - 1, +n || 0), st = TASTING_STEPS[i], last = i === TASTING_STEPS.length - 1; if (!b) return SCREENS.brewed(id); const sc = SENSORY.find((s) => s.key === st.show), p = `brewed/${enc(id)}/taste`;
    return `${top_(e(st.title), i ? `guided/${enc(id)}/${i - 1}` : p)}<div class="prog" style="margin:-6px 0 18px" role="img" aria-label="Question ${i + 1} of ${TASTING_STEPS.length}">${TASTING_STEPS.map((_, q) => `<i class="${q <= i ? "on" : ""}"></i>`).join("")}</div>
      <div class="stack"><p style="font-size:1.069rem">${e(st.text)}</p>${st.wait ? `<p class="pill" style="justify-self:start" id="gwait"></p>` : ""}${sc ? scaleQ(b, sc) : st.show === "tags" ? tagsQ(b) : st.show === "rating" ? rateQ(b) + notesQ(b) : ""}<p class="change small">${e(st.tip)}</p></div>
      ${cta(`${lnk(p, "Full form")}<button class="btn pri" data-replace data-go="${last ? p : `guided/${enc(id)}/${i + 1}`}">${last ? "Done" : "Next"}</button>`)}`;
  },
  library(tab = "recipes") {
    return `${top_("Library", null, `<button class="icon" data-act="sheet|add" aria-label="Add a coffee or recipe">${I(IC.plus)}</button>`)}<div class="seg" style="margin-bottom:14px">${[["recipes", `Recipes (${recipes().length})`], ["coffees", `Coffees (${coffees().length})`], ["creative", "Creative"]].map(([k, n]) => `<a href="#/library/${k}" data-replace ${k === tab ? 'aria-current="page"' : ""}>${n}</a>`).join("")}</div>` + (tab === "coffees" ? coffeesView() : tab === "creative" ? creativeView() : recipesView());
  },
  drink(id) {
    const d = drinkById(id); if (!d) return SCREENS.library("creative"); const r = baseOf(d), on = S.drink === d.id, k = on && r ? current() : null, dose = k?.dose || d.doseG, say = drinkAt(d, dose), kind = beanKind(coffee()), ol = (l) => `<ol class="how">${l.map((x) => `<li>${x}</li>`).join("")}</ol>`;
    return `${top_(e(d.name), "library/creative")}<div class="stack"><p>${e(d.line)}</p>
      <p><b>Coffee that suits it:</b> ${e(d.suitText)}${d.avoid ? ` ${e(d.avoidText)}` : ""}${coffee() && !S.guest && d.avoid?.includes(kind) ? ` <b>Your ${kind} coffee may get lost in it.</b>` : ""}</p>
      <section class="sec" style="margin-top:8px"><h2>You need</h2><ul class="how"><li>${dose} g coffee, on the ${dName(d.dripper)}</li>${d.need.map((x) => `<li>${say(x)}</li>`).join("")}</ul></section>
      <section class="sec" style="margin-top:8px"><h2>Before you brew</h2>${ol([...(d.first || []).map(say), ...(d.server || []).map(say), ...(d.filter ? [say(d.filter)] : []), "The scale is set to zero after all of this, so the guide counts only water."])}</section>
      <section class="sec" style="margin-top:8px"><h2>Brew</h2>${r ? stepList(k ? k.br : r) : `<p class="muted">The base recipe loads when you're online.</p>`}</section>
      <section class="sec" style="margin-top:8px"><h2>${d.hot ? "After" : "Mix"}</h2>${ol(d.mix.map(say))}</section>
      <p class="small muted">${e(d.from)}</p></div>${cta(r ? `<button class="btn pri big" data-act="usedrink|${e(d.id)}">${on ? "Back to this brew" : "Make this next"}</button>` : `<button class="btn big" data-go="library/creative">Back</button>`)}`;
  },
  coffee(id) {
    const c = coffee(id); if (!c) return SCREENS.library("coffees"); const ranked = best4(id), traits = beanTraits(c), missing = beanKind(c) === "dark" ? [] : ["variety", "altitude"].filter((f) => !c[f]), h = H(), bs = h.filter((b) => b.coffeeId === id), rated = bs.filter((b) => b.taste?.rating && good(b)), best = [...rated].sort((a, b) => b.taste.rating - a.taste.rating)[0], rs = recipes(), days = daysOffRoast(c.roastDate);
    const by = [...new Set(rated.map((b) => recipeOf(b, rs).name))].map((n) => { const l = rated.filter((b) => recipeOf(b, rs).name === n); return { n, k: l.length, a: l.reduce((z, b) => z + b.taste.rating, 0) / l.length }; }).sort((a, b) => b.a - a.a);
    return `${top_(e(c.name || "Coffee"), "library/coffees")}<p class="muted" style="margin:-8px 0 14px">${e([c.roaster, c.country, c.region, c.process, c.variety].filter(Boolean).join(" · "))}</p>
      <div class="stack">${c.photo ? `<img class="bigphoto" src="${e(c.photo)}" alt="Bag">` : ""}<p>${days != null ? `<b>${days} days off roast:</b> ${e(restNote(days))}.` : "Roast date not set."}${c.tastingNotes ? ` Roaster's notes: ${e(c.tastingNotes)}.` : ""}</p>${!rated.length && c.startingPoint ? `<p><b>Starting point:</b> ${e(c.startingPoint)}</p>` : ""}
      ${best ? `<p><b>Best so far ${best.taste.rating}/10:</b> ${e(recipeOf(best, rs).name)}${grindOfBrew(best) ? `, grind ${e(grindOfBrew(best))}` : ""}${waterOfBrew(best) ? `, ${waterOfBrew(best)} °C` : ""}.</p>` : ""}<button class="btn pri big" data-act="brewcoffee|${e(c.id)}">Brew this coffee</button></div>
      <section class="sec"><h2>Which dripper?</h2>${ranked.length ? `<p class="small muted">Best first, from the bean and your ratings.</p>${traits.notes.length ? `<ul class="small traits">${traits.notes.map((x) => `<li><b>${x.what}:</b> ${e(x.text)}</li>`).join("")}</ul>` : ""}${missing.length ? `<p class="small muted">Add the ${missing.join(" and ")} for a closer match.</p>` : ""}` : beanKind(c) ? "" : `<p class="small muted">Add the process, such as washed or natural, to get a best match.</p>`}<div class="list">${[...new Set([...ranked.map((x) => x.dripper), ...Object.keys(DR).filter((d) => !S.skip.includes(d))])].map((d, i) => { const s = sug(id, d), w = ranked.find((x) => x.dripper === d); return `<button class="li" data-act="brewcoffee|${e(c.id)}|${d}"><span class="g"><b>${DR[d]}: ${e(shortName(s.r))}</b>${w ? `<span class="s">${i === 0 ? "<strong>Best match.</strong> " : ""}${e(w.why)}</span>` : ""}<span class="s">${e({ coach: "Coach's change: " + s.why, exp: "Your experiment", last: "Last used with this coffee", bean: `Matched to ${beanKind(c)} coffee`, usual: "A safe start" }[s.kind])}</span></span>${I(IC.go, 20)}</button>`; }).join("")}</div></section>
      ${by.length ? `<section class="sec"><h2>Recipes compared</h2><table><thead><tr><th>Recipe</th><th>Brews</th><th>Average</th></tr></thead><tbody>${by.map((q) => `<tr><td>${e(q.n)}</td><td>${q.k}</td><td><b>${q.a.toFixed(1)}</b></td></tr>`).join("")}</tbody></table>${by.some((q) => q.k < 2) ? `<p class="small muted">One brew can be luck. Compare after two or more of each.</p>` : ""}</section>` : ""}
      <section class="sec"><h2>Brews</h2>${bs.length ? `<div class="list">${bs.map(brewRow).join("")}</div>` : `<p class="muted">None yet.</p>`}</section>
      <section class="sec"><h2>This bag</h2><div class="list">${li(`coffeeedit/${enc(c.id)}`, "Edit details", "Fields and roast date")}${c.status === "sealed" ? act(`bag|${c.id}|open`, "Opened today", "Currently sealed") : ""}${c.status !== "finished" ? act(`bag|${c.id}|finished`, "Mark as finished", "Its brews stay in the journal") : act(`bag|${c.id}|open`, "Put back in use", "")}${act(`ask|delcoffee|${c.id}`, `<span class="bad">Delete coffee</span>`, "Its brews stay in the journal")}</div></section>`;
  },
  coffeeedit(id) {
    const c = M.bean || coffee(id) || {}, known = !!coffee(id);
    return `${top_(known ? "Edit coffee" : "New coffee", known ? `coffee/${enc(id)}` : "library/coffees")}${M.beanSay ? `<div class="note" style="margin-bottom:12px"><span id="beanSay">${e(M.beanSay)}</span></div>` : ""}${c.photo ? `<img class="bigphoto" src="${e(c.photo)}" alt="Bag">` : ""}
      <form id="cf" class="two" style="margin-top:12px">${COFFEE_FIELDS.map(([k, n]) => `<label class="f">${n}<input name="${k}" ${k === "roastDate" ? 'type="date"' : ""} value="${e(c[k])}"></label>`).join("")}</form>${c.otherText ? `<p class="small muted" style="margin-top:10px">Also on the bag: ${e(c.otherText)}</p>` : ""}${c.startingPoint ? `<p style="margin-top:10px"><b>Starting point:</b> ${e(c.startingPoint)}</p>` : ""}${cta(`<button class="btn pri big" data-act="savecoffee|${known ? e(id) : ""}">Save coffee</button>`)}`;
  },
  recipe(id) {
    const r = recipe(id); if (!r) return SCREENS.library(); const g = E.grinderFor(r, null), tight = tightGaps(timelineOf(r), r.doseG);
    return `${top_(e(r.name), "library/recipes")}<div class="stack"><p class="muted">${[dName(r.dripper), r.doseG && ratio(waterOf(r), r.doseG), badge(r)].filter(Boolean).join(" · ")}</p>${facts([["Coffee", r.doseG ? `${r.doseG} g` : "–"], ["Water", `${waterOf(r)} g`], ["Kettle", r.waterC ? `${r.waterC} °C` : "–"], [`Grind${g && !g.exact ? " (est.)" : ""}`, e(g?.setting || shortGrind(r.grind))]])}
      ${tight.length ? `<div class="note"><b>Tight timing</b>${tight.map((x) => `<span>${e(x)}</span>`).join("")}</div>` : ""}${stepList(r)}
      <details><summary>Notes and source</summary><div class="stack">${r.notes ? `<p style="white-space:pre-line">${e(r.notes)}</p>` : ""}${r.grind ? `<p>Grind as written: ${e(r.grind)}</p>` : ""}${r.source ? `<p class="muted">From: ${e(r.source)}</p>` : ""}</div></details>
      <div class="rowb">${r.doseG ? `<button class="btn" data-act="sheet|scaler|${e(r.id)}">Scaled copy</button>` : ""}<button class="btn" data-act="share|${e(r.id)}">Share</button>${lnk(`recipeedit/${enc(r.id)}`, "Edit")}</div>
      <button class="link" style="color:var(--bad);justify-self:start" data-act="ask|delrecipe|${e(r.id)}">Delete recipe</button></div>${cta(`<button class="btn pri big" data-act="userecipe|${e(r.id)}">Use for my next brew</button>`)}`;
  },
  recipeedit(id = "new") {
    const r0 = recipe(id) || { name: "", dripper: S.dripper, doseG: S.usualDose, waterC: 93, grind: "", notes: "", cues: [], plan: "0:10=45", steps: [{ start: "0:00", end: "0:10", toG: 45 }] };
    if (M.ed?.id !== id) { const ed = editorRows(r0); M.ed = { id, ...ed, was: JSON.stringify([r0.dripper, ed]), f: { name: r0.name, dripper: r0.dripper, doseG: r0.doseG ?? "", waterC: r0.waterC ?? "", grind: r0.grind || "", notes: r0.notes || "" } }; }
    const D = M.ed, f = D.f, N = { pour: "Pour", valve: "Valve", water: "Kettle temperature", swirl: "Swirl", end: "Dripper off" };
    return `${top_(id === "new" ? "New recipe" : "Edit recipe", id === "new" ? "library/recipes" : `recipe/${enc(id)}`)}<form id="rf" class="stack"><label class="f">Name<input name="name" value="${e(f.name)}"></label>
      <div class="two"><label class="f">Dripper<select name="dripper">${DRIPPERS.map(([k, n]) => `<option value="${k}" ${f.dripper === k ? "selected" : ""}>${n}</option>`).join("")}</select></label><label class="f">Coffee (g)<input name="doseG" inputmode="decimal" value="${e(f.doseG)}"></label><label class="f">Kettle °C<input name="waterC" inputmode="decimal" value="${e(f.waterC)}"></label><label class="f">Grind (number or words)<input name="grind" value="${e(f.grind)}"></label></div><h2 style="margin-top:8px">Steps</h2>
      ${f.dripper === "switch" ? `<label class="f">Valve before the first pour<select name="valve"><option value="">Not said</option>${["closed", "open"].map((v) => `<option value="${v}" ${D.valve === v ? "selected" : ""}>${cap(v)}</option>`).join("")}</select></label>` : ""}
      ${D.rows.map((x, i) => `<fieldset style="border:0;border-bottom:1px solid var(--line);padding:0 0 12px;margin:0;min-width:0"><legend style="padding:0;font-weight:650;display:flex;gap:8px;align-items:center;width:100%">${ico(x.kind, x.to || "open", 22)}<span style="flex:1">${N[x.kind] || x.kind}</span><button type="button" class="icon" data-act="edrm|${i}" aria-label="Remove step ${i + 1}">${I(IC.x, 20)}</button></legend>
        <div style="display:grid;grid-template-columns:repeat(${x.kind === "pour" ? 3 : 2},minmax(0,1fr));gap:8px"><label class="f">${x.kind === "pour" ? "Start" : "At"}<input data-ed="${i}|at" value="${e(x.at)}"></label>${x.kind === "pour" ? `<label class="f">Finish by<input data-ed="${i}|end" value="${e(x.end)}"></label><label class="f">To (g)<input data-ed="${i}|to" inputmode="decimal" value="${e(x.to)}"></label>` : x.kind === "valve" ? `<label class="f">Set to<select data-ed="${i}|to"><option value="open" ${x.to === "open" ? "selected" : ""}>Open</option><option value="closed" ${x.to === "closed" ? "selected" : ""}>Closed</option></select></label>` : x.kind === "water" ? `<label class="f">To °C<input data-ed="${i}|to" inputmode="decimal" value="${e(x.to)}"></label>` : ""}</div>${x.kind === "pour" ? `<label class="f" style="margin-top:8px">Where and how<input data-ed="${i}|where" maxlength="80" value="${e(x.where)}" placeholder="centre circles"></label>` : ""}</fieldset>`).join("")}
      <div class="chips" role="group" aria-label="Add a step">${[["pour", "Pour"], ...(f.dripper === "switch" ? [["valve", "Valve"]] : []), ["water", "Temperature"], ["swirl", "Swirl"]].map(([k, n]) => `<button type="button" class="chip" data-act="edadd|${k}">+ ${n}</button>`).join("")}</div>
      <label class="f">Water added to the server after (bypass, g)<input name="bypass" inputmode="decimal" value="${e(D.bypass)}" placeholder="none"></label><label class="f">Notes<textarea name="notes" rows="4" maxlength="1000">${e(f.notes)}</textarea></label><p id="rerr" class="bad" role="alert"></p></form>${cta(`<button class="btn pri big" data-act="saverecipe|${e(id)}">Save recipe</button>`)}`;
  },
  newrecipes() { const l = news(); return `${top_("New recipes", "library/recipes")}${l.length ? `<div class="stack"><p>Nothing is added until you tap Add. Your own recipes don't change.</p>${l.map((r) => `<div class="card stack"><div><h2>${e(r.name)}</h2><p class="muted">${dName(r.dripper)} · ${e(recipeSub(r))}</p></div>${r.notes ? `<p class="small">${e(first(r.notes))}</p>` : ""}<details><summary>Steps and source</summary><div class="stack">${stepList(r)}${r.notes ? `<p class="small" style="white-space:pre-line">${e(r.notes)}</p>` : ""}${r.source ? `<p class="small muted">From: ${e(r.source)}</p>` : ""}</div></details><div class="rowb"><button class="btn" data-act="newskip|${e(r.key)}">Not for me</button><button class="btn pri" data-act="newadd|${e(r.key)}">Add</button></div></div>`).join("")}${l.length > 1 ? `<button class="btn" data-act="newall">Add all ${l.length}</button>` : ""}</div>` : `<p>Nothing new. New ones appear here and on the Brew screen.</p>`}`; },
  import() {
    const im = M.imp || E.state.imported;
    return `${top_("Add from a link", "library/recipes")}<div class="stack">${im?.error ? `<p class="bad"><b>${e(im.error)}</b></p>` : ""}${im?.rs?.length ? im.rs.map((r) => `<div class="card stack"><div><h2>${e(r.name)}</h2><p class="muted">${dName(r.dripper)} · ${recipeSub(r)}</p></div>${stepList(r)}${r.notes ? `<p class="small">${e(r.notes)}</p>` : ""}</div>`).join("") + `<button class="btn pri big" data-act="addimp|1">${im.rs.length > 1 ? "Add all, use the first" : "Add and use for my next brew"}</button><button class="btn" data-act="addimp|">Just add</button>`
      : `<p>Paste a recipe link from Claude Code or a friend.</p><label class="f">Recipe link<textarea id="lnk" rows="3" placeholder="https://s0rtega.github.io/BooKoo-Web/#recipe=…"></textarea></label><button class="btn pri" data-act="readlink">Check the link</button>`}</div>`;
  },
  journal() {
    const h = H(), bs = h.filter((b) => M.jf === "all" || (M.jf === "guest" ? b.guest : b.coffeeId === M.jf)), x = E.state.exp, n = Math.min(bs.length, M.jn || 40), due = backupDue(h, E.lastBackupAt());
    return `${top_("Journal")}<label class="f" style="margin-bottom:8px">Show<select data-chg="jf"><option value="all">All coffees</option>${coffees().map((c) => `<option value="${e(c.id)}" ${M.jf === c.id ? "selected" : ""}>${e(c.name || coffeeTitle(c))}</option>`).join("")}${h.some((b) => b.guest) ? `<option value="guest" ${M.jf === "guest" ? "selected" : ""}>Guest brews</option>` : ""}</select></label>
      <div class="list">${bs.slice(0, n).map(brewRow).join("") || `<p class="muted" style="padding:16px 0">${h.length ? "No brews here yet." : "Your brews appear here."}</p>`}</div>${bs.length > n ? `<button class="btn" style="width:100%;margin-top:12px" data-act="jmore">Show older brews (${bs.length - n})</button>` : ""}
      <section class="sec"><h2>Find the best setting</h2><div class="list">${li("experiment", x ? `${e(VARIABLES[x.variable]?.label)}: ${e(x.values.join(", "))}` : "Start an experiment", x ? `${e(coffee(x.coffeeId)?.name || x.coffee || "")} · ${x.done ? "finished" : `next brew uses ${e(E.state.expValue)}`}` : "Change one thing over 3 or 4 brews")}</div></section>
      <section class="sec"><h2>Keep it safe</h2><div class="list">${li("settings/data", "Backup", due.since ? `${due.since} brew${due.since > 1 ? "s" : ""} since your last backup` : h.length ? "Up to date" : "Nothing to back up yet")}</div></section>`;
  },
  experiment() {
    const x = E.state.exp, cs = coffees().filter((c) => c.status !== "finished");
    if (!x) return `${top_("New experiment", "journal")}${cs.length ? `<form id="xf" class="stack"><p>Keep the recipe fixed and change one thing in small steps over 3 or 4 brews.</p><label class="f">What to change<select name="v" data-chg="xv">${Object.entries(VARIABLES).map(([k, v]) => `<option value="${k}">${v.label}${v.unit ? ` (${v.unit})` : ""}</option>`).join("")}</select></label><label class="f">Values to try, separated by commas<input name="vals" id="xvals" placeholder="${VARIABLES.grind.example}"></label><p class="small muted">The app sets the value for each brew. For “something else” it reminds you.</p><label class="f">Coffee<select name="c">${cs.map((c) => `<option value="${e(c.id)}" ${c.id === S.coffeeId ? "selected" : ""}>${e(c.name || coffeeTitle(c))}</option>`).join("")}</select></label><p class="small muted">It uses the dripper and recipe the app would suggest for that coffee now.</p><button type="button" class="btn pri big" data-act="xstart">Start experiment</button></form>` : `<p>Add a coffee first: an experiment compares brews of the same one.</p>${lnk("coffeeedit/new", "Add a coffee", "pri")}`}`;
    const v = VARIABLES[x.variable] || VARIABLES.other, rows = experimentRows(x, H()), left = H().filter((b) => b.experiment?.id === x.id && (b.experiment.off || !good(b))), best = rows.filter((q) => q.rating != null).sort((a, b) => b.rating - a.rating)[0], dry = SENSORY.find((s) => s.key === "dryness").words;
    return `${top_(`${v.label} test`, "journal")}<div class="stack"><p class="muted">${e([coffee(x.coffeeId)?.name || x.coffee, x.dripper && dName(x.dripper), recipe(x.base?.recipeId)?.name || x.base?.recipe?.name].filter(Boolean).join(", "))}. Everything else stays the same.</p>${x.done ? "" : `<div class="scale"><span><b>Next brew uses</b></span><div class="o">${x.values.map((q) => `<button data-act="xnext|${e(q)}" aria-pressed="${E.state.expValue === q}" style="font-size:1.069rem">${e(q)}</button>`).join("")}</div></div>`}
      <table><thead><tr><th>${v.unit || "Value"}</th><th>Brews</th><th>Rating</th><th>Dry finish</th><th>Drawdown</th></tr></thead><tbody>${rows.map((q) => `<tr><td><b>${e(q.value)}</b></td><td>${q.brews}</td><td>${q.rating?.toFixed(1) ?? "–"}</td><td>${q.dryness ? dry[Math.round(q.dryness) - 1] : "–"}</td><td>${q.drawdownS != null ? Math.round(q.drawdownS) + " s" : "–"}</td></tr>`).join("")}</tbody></table>${left.length ? `<p class="small"><b>${left.length} left out:</b> ${left.map((q) => e(q.experiment.off ? `also changed ${q.experiment.off}` : low(tags(q)))).join("; ")}.</p>` : ""}
      ${best ? `<p><b>Best so far: ${e(best.value)}</b> (${best.rating.toFixed(1)}). Repeat the best two before settling: one brew each can be luck.</p>` : ""}${x.done || !coffee(x.coffeeId) ? "" : `<button class="btn pri big" data-act="brewcoffee|${e(x.coffeeId)}|${x.dripper || ""}">Brew ${e(E.state.expValue)}${unit(x)} next</button>`}<div class="rowb">${x.done ? `<button class="btn" data-act="xnew">New experiment</button>` : `<button class="btn" data-act="xdone">Finish</button>`}<button class="btn danger" data-act="ask|xdel">Discard</button></div></div>`;
  },
  learn() { const runs = E.loadPractice(), b = H().find(good);
    return `${top_("Learn")}<div class="list">${li("howto", "How to brew with the app", "Set up once, then five steps each time")}</div><section class="sec"><h2>Pour practice</h2><p class="muted">Water and kettle only, server on the scale.</p><div class="list">${Object.entries(DRILLS).map(([k, d]) => { const s = practiceStats(runs, k); return li(`practice/${k}`, e(d.title), s ? `best ${s.best}, ${s.runs} run${s.runs > 1 ? "s" : ""}` : "not tried yet", s ? `${s.last}/100` : ""); }).join("")}</div></section>
      <section class="sec"><h2>Tasting</h2><div class="list">${b ? li(`guided/${enc(idOf(b))}/0`, "Guided tasting", `${TASTING_STEPS.length} short steps, on your last brew`) : ""}${li("school", "Tasting school", `${TRAINING.length} kitchen exercises`)}</div></section>`; },
  howto: () => `${top_("How to brew with the app", "learn")}<h2>Once</h2><ol class="how" style="margin:10px 0 24px"><li>Connect the scale.</li><li><a class="il" href="#/settings/gear">Weigh each dripper</a> with a wet paper, so lifting it off gives your drink weight.</li><li>iPhone Settings, Display & Brightness, Auto-Lock: 5 minutes or Never.</li></ol><h2>Each brew</h2><ol class="how" style="margin-top:10px"><li>Pick coffee and dripper. Accept the recipe or change it.</li><li>Follow the three set-up screens. Ready tares the scale with everything on it.</li><li>Pour. The clock starts with the first water, not the button. While you pour, the big number is what your scale shows, with the target under it. Blue means pour, brown means do something with your hands, plain means wait, red means stop. If you run late, the later steps move with you.</li><li>When the surface turns matte, tap Bed dry and lift the dripper off. The recording stops by itself.</li><li>Rate it. The coach gives one change, and your next brew uses it.</li></ol><h2 style="margin:24px 0 8px">Tones</h2><p>3-2-1 ticks, then a long beep: pour. Double beep: a few grams left. Falling tone: valve. Low: pour faster. High: pour slower. Silence is good.</p><button class="btn" style="margin-top:12px" data-act="testtones">Test tones</button>`,
  practice(k = "steady") { const d = DRILLS[k] || DRILLS.steady, s = practiceStats(E.loadPractice(), k); return `${top_(e(d.title), "learn")}<div class="stack"><p style="font-size:1.069rem">${e(d.how)}</p>${k === "steady" ? `<div class="scale"><b>Target rate (g/s)</b><div class="o">${[3, 4, 5, 6, 7].map((v) => `<button data-act="rate|${v}" aria-pressed="${M.rate === v}" style="font-size:1.069rem">${v}</button>`).join("")}</div></div>` : ""}${M.score?.k === k ? `<div class="card stack"><p style="font-size:1.8rem;font-weight:750">${e(M.score.head)}</p><p class="muted">${e(M.score.detail)}</p><p>${e(M.score.tip)}</p></div>` : ""}<p class="muted">${s ? `Last ${s.last}, best ${s.best}, ${s.runs} run${s.runs > 1 ? "s" : ""}.` : "No runs yet."}</p>${linked() ? `<button class="btn pri big" data-act="drill|${k}">Start drill</button><p class="small muted">Put the empty server on the scale. Starting tares it.</p>` : `<button class="btn pri big" data-act="sheet|scale">Connect the scale first</button>`}</div>`; },
  drill: (k) => `<h1 class="vh" tabindex="-1">Drill</h1><div class="drill"><div class="a" id="dA"></div><div class="n" id="dN"></div><div class="b" id="dB"></div></div>${cta(`<button class="btn big" data-act="drillstop|${e(k)}">Stop drill</button>`)}`,
  school: () => `${top_("Tasting school", "learn")}<p class="muted" style="margin-bottom:12px">One or two a week, with things from your kitchen.</p>${TRAINING.map((x) => `<details><summary>${e(x.title)}</summary><div class="stack"><p><b>You need:</b> ${e(x.what)}</p><p>${e(x.how)}</p><p class="muted">Trains: ${e(x.learn)}</p></div></details>`).join("")}`,
  settings(p) {
    const key = E.store.get(E.KEY_KEY), due = backupDue(H(), E.lastBackupAt());
    if (p === "scale") return `${top_("Scale", "settings")}${scaleBody()}`;
    if (p === "gear") return `${top_("My gear", "settings")}<div class="stack"><label class="f">Grinder<select data-chg="grinder">${GRINDERS.map(([k, n]) => `<option value="${k}" ${E.$("grinder").value === k ? "selected" : ""}>${n}</option>`).join("")}</select></label><label class="f">Kalita size<select data-chg="kalita"><option value="">Not sure yet</option>${["155", "185"].map((v) => `<option ${S.kalita === v ? "selected" : ""}>${v}</option>`).join("")}</select></label><p class="small muted">The number is usually printed under the dripper or on the box. The 155 takes smaller papers.</p><label class="f">Usual dose (g)<input data-chg="usualDose" inputmode="decimal" value="${S.usualDose}"></label><h2 style="margin-top:12px">Dripper with a wet paper</h2><p class="muted">One weight per dripper. Lifting it off then gives your drink weight.</p>${Object.keys(DR).map((d) => `<div style="display:flex;gap:10px;align-items:end"><label class="f" style="flex:1">${DR[d]} (g)<input inputmode="decimal" data-dg="${d}" value="${e(S.dripperG[d] || "")}" placeholder="not weighed"></label><button class="btn" data-act="weighdr|${d}">Weigh</button></div>`).join("")}<p class="small muted">Tare the empty scale first, put the dripper with its wet paper on it, wait a second, then tap Weigh.</p><h2 style="margin-top:12px">Suggest these drippers</h2><p class="muted">Switch one off if you don't have it, or have no papers for it.</p><div>${Object.keys(DR).map((d) => togRow(`skip-${d}`, !S.skip.includes(d), d === "alpha" ? "V60 Alpha 01" : DR[d])).join("")}</div></div>`;
    if (p === "sound") return `${top_("Sound and camera", "settings")}${togRow("tones", E.$("tones").checked, "Tones", "Ticks, pour, stop, valve, faster and slower")}<button class="btn" style="margin:12px 0" data-act="testtones">Test tones</button>${togRow("voice", E.$("speakCues").checked, "Spoken cues", "Not every iPhone browser can speak. The screen and tones carry every step.")}${togRow("video", E.$("camOn").checked, "Record video", "You can also switch it at the last set-up screen")}`;
    if (p === "coach") return `${top_("Coach", "settings")}<div class="stack"><label class="f">Claude API key<input type="password" id="key" placeholder="${key ? `Saved, ends …${e(key.slice(-4))}` : "sk-ant-…"}" autocomplete="off" spellcheck="false"></label><div class="rowb"><button class="btn pri" data-act="savekey">Save key</button><button class="btn" data-act="forgetkey">Forget key</button></div><p class="small muted">Create one at console.anthropic.com. Kept only in this browser, sent only to Anthropic, billed per use to your Console account.</p><label class="f">About you and your gear<textarea rows="6" maxlength="2000" data-chg="profile">${e(E.store.get(E.PROFILE_KEY) || "")}</textarea></label><p class="small muted">Coaching sends this profile, the brew with its tasting, your last 6 brews and the coffee's details. Nothing else leaves the phone unless you share it.</p></div>`;
    if (p === "data") return `${top_("Backup and files", "settings")}<div class="stack"><p>${!H().length ? "No brews yet." : due.since ? `<b>${due.since} brew${due.since > 1 ? "s" : ""} since your last backup.</b>` : "<b>Your last backup file covers every brew.</b>"} Everything lives in this browser only.</p><button class="btn pri big" data-act="backup">Back up everything</button><button class="btn" data-act="restore">Restore from a backup</button><p class="small muted" id="bkSay" role="status"></p><p class="small muted">One file with brews, coffees, recipes and profile, without your API key. Restoring only adds what's missing.</p><div class="list">${act("exportcoffees", "Export coffees", "For Claude Code's coffee database")}</div><p class="small muted">Up to 500 brews are kept: recent ones with full curves, older ones as summaries.</p></div>`;
    return `${top_("Settings", "brew")}<div class="list">${li("settings/scale", "Scale", linked() ? `Connected${isDemo() ? " (demo)" : `, battery ${E.state.live.battery ?? "–"} %`}` : "Not connected")}${li("settings/gear", "My gear", "Grinder, drippers, usual dose")}${li("settings/sound", "Sound and camera", `Tones ${E.$("tones").checked ? "on" : "off"}, video ${E.$("camOn").checked ? "on" : "off"}`)}${li("settings/coach", "Coach", key ? "Key saved" : "API key and your profile")}${li("settings/data", "Backup and files", due.since ? `${due.since} since your last backup` : "")}</div>
      <section class="sec"><h2>On trial</h2><p class="small">This is the new app. It shares your brews, coffees and recipes with the usual one, so you can switch at any time.</p><a class="btn" style="color:inherit;text-decoration:none" href="${e(location.pathname)}">Open the usual app</a></section><p class="small muted" style="margin-top:20px">Version ${e(E.APP_VERSION)}. A new version can take 10 minutes to arrive. Works with BooKoo Themis Ultra and Mini. Firmware and calibration stay in the BooKoo app.</p>`;
  },
};
const coffeesView = () => { const o = { open: 0, sealed: 1, finished: 2 }, h = H(); return `<div class="list">${[...coffees()].sort((a, b) => (o[a.status] ?? 1) - (o[b.status] ?? 1)).map((c) => { const s = coffeeStats(c, h.filter(good)); return li(`coffee/${enc(c.id)}`, e(c.name || coffeeTitle(c)), `${e(beanSub(c))}<br>${e(c.status || "")}${s.brews ? ` · ${s.brews} brew${s.brews > 1 ? "s" : ""}${s.best ? `, best ${s.best.rating}/10` : ""}` : ""}`, "", bag(c)); }).join("") || `<p class="muted" style="padding:16px 0">No coffees yet.</p>`}</div><button class="btn pri big" style="margin-top:14px" data-act="photo">Add from bag photos</button>`; };
function filtered() { const f = M.filter, q = f.q.toLowerCase(), k = beanKind(coffee()); return recipes().filter((r) => (f.d === "all" || onDripper(r, f.d)) && (!q || `${r.name} ${r.notes} ${r.source}`.toLowerCase().includes(q)) && (!f.fit || !k || new RegExp(k.replace("anaerobic", "anaerobic|ferment"), "i").test(`${r.name} ${r.notes}`))); }
const creativeView = () => { const c = S.guest ? null : coffee(), k = beanKind(c); return `<div class="stack"><p>Mixed and iced drinks that start with a pour-over.</p><div class="list">${drinksFor(k).map(({ d, fit }) => li(`drink/${d.id}`, e(d.name), `${e(d.line)}<br>${dName(d.dripper)}, ${d.doseG} g${d.hot ? ", hot" : ", iced"}${k && fit === 0 ? ` · <b style="display:inline">suits your ${k} coffee</b>` : ""}`)).join("")}</div>
    <details><summary>Why light roasts get lost, and the fix</summary><div class="stack"><p><b>Mostly it's dilution.</b> A normal pour-over is already at drinking strength, so ice and a mixer make it watery. Milk also mutes acidity and aroma, which is most of what a light roast has to offer.</p><p><b>Count ice and mixer as water.</b> These bases are brewed short and strong, so the whole drink stays near 1:16.</p><p><b>Add the mixer in steps</b> and stop while you can still name the coffee.</p></div></details>
    <p class="small muted">Creative brews stay in your journal, but not in your averages or the coach's plan for the coffee.</p></div>`; };
const recipesView = () => { const k = beanKind(coffee()); return `${news().length ? `<div class="list" style="margin-bottom:12px">${li("newrecipes", newsLine(news().length), "Have a look and add the ones you like")}</div>` : ""}<div class="stack"><input type="search" data-q placeholder="Search recipes" aria-label="Search recipes" value="${e(M.filter.q)}"><div class="chips" role="group" aria-label="Filter">${["all", ...DRIPPERS.map(([d]) => d).filter((d) => recipes().some((r) => onDripper(r, d)))].map((d) => `<button class="chip" data-act="fd|${d}" aria-pressed="${M.filter.d === d}">${d === "all" ? "All" : e(dName(d))}</button>`).join("")}${k ? `<button class="chip" data-act="ffit" aria-pressed="${M.filter.fit}">For ${k}</button>` : ""}</div><div id="rl">${recipeRows()}</div></div>`; };
const recipeRows = () => { const l = filtered(); return l.length ? `<div class="list">${l.map((r) => li(`recipe/${enc(r.id)}`, e(r.name), e(recipeSub(r)))).join("")}</div>` : `<p class="muted">${recipes().length ? "Nothing matches. Clear the search or pick All." : "No recipes yet. Add one from a link, or save what the coach suggests."}</p>`; };

// ------------------------------------------------------------------ taste, coach, data
const T0 = (b) => ({ rating: null, notes: "", coffee: b.guest ? b.guest.coffee || "" : coffee(b.coffeeId) ? coffeeTitle(coffee(b.coffeeId)) : b.name || "", coffeeId: b.coffeeId || null, grind: b.guest?.set || b.setup?.grind || "", waterC: b.setup?.waterC || null, changed: "", sensory: {}, tags: [], drinkG: b.summary?.drinkG ?? null });
/** Answers are kept as you tap. */
function taste(b, p) {
  const t = { ...T0(b), ...(b.taste || {}), ...p }, more = { taste: t };
  if ("coffeeId" in p) { more.coffeeId = p.coffeeId || null; const c = coffee(p.coffeeId); t.coffee = c ? coffeeTitle(c) : ""; }
  if ("drinkG" in p && !b.timer) more.summary = resummarise({ ...b, taste: t });
  patch(b, more);
}
const sen = (b) => b.taste?.sensory || {}, bid = (b) => e(idOf(b));
const scaleQ = (b, sc) => `<div class="scale" role="group" aria-label="${e(sc.label)}"><b>${e(sc.label)}</b><div class="o">${sc.values.map((v, i) => `<button data-act="sen|${bid(b)}|${sc.key}|${v}" aria-pressed="${sen(b)[sc.key] === v}">${sc.words[i]}</button>`).join("")}</div></div>`;
const rateQ = (b) => `<div class="stack" style="gap:6px"><div class="rat" role="group" aria-label="Rating out of 10">${[...Array(10)].map((_, i) => `<button data-act="rating|${bid(b)}|${i + 1}" aria-pressed="${b.taste?.rating === i + 1}">${i + 1}</button>`).join("")}</div><p class="small muted" style="display:flex;justify-content:space-between"><span>undrinkable</span><span>best ever</span></p></div>`;
const tagsQ = (b) => { const tg = b.taste?.tags || [], G = FLAVOUR_GROUPS.find((g) => g.group === M.og); return `<div class="stack"><b>Flavours</b><div class="chips">${FLAVOUR_GROUPS.map((g) => `<button class="chip" data-act="grp|${bid(b)}|${e(g.group)}" aria-pressed="${tg.includes(g.group.toLowerCase()) || g.tags.some((t) => tg.includes(t))}" aria-expanded="${M.og === g.group}">${e(g.group)}</button>`).join("")}</div>${G ? `<div class="chips" role="group" aria-label="${e(G.group)}" style="padding-left:12px;border-left:4px solid var(--accent)">${[G.group.toLowerCase(), ...G.tags].map((t, i) => `<button class="chip" data-act="tag|${bid(b)}|${e(t)}" aria-pressed="${tg.includes(t)}">${i ? e(t) : "just " + e(t)}</button>`).join("")}</div>` : ""}</div>`; };
const notesQ = (b) => `<label class="f">Notes (the keyboard's microphone works)<textarea rows="3" data-note="${bid(b)}">${e(b.taste?.notes)}</textarea></label>`;
/** What the brew measured, in one line. Never a number that wasn't measured. */
function resultLine(b) {
  const w = b.summary?.finalWeightG, d = dryS(b);
  if (b.early != null) return `<div class="note"><span><b>Stopped early, at ${mm(b.early)}.</b> ${w ? `${Math.round(w)} g poured. ` : ""}It's left out of comparisons.</span></div>`;
  if (b.timer) return `<p><b>Timer only, weight not measured.</b>${d != null ? ` Bed dry at ${mm(d)}.` : ""}</p>`;
  return `<p class="num"><b>${w ? Math.round(w) : "–"} g</b> water${d != null ? ` · dry at <b>${mm(d)}</b>` : ""}${b.summary?.drinkG ? ` · <b>${Math.round(b.summary.drinkG)} g</b> in the cup` : ""}</p>`;
}
/** After brewing a base: how to finish the drink. Folded away once it's rated. */
function mixCard(b) {
  const d = b.creative && b.early == null ? drinkById(b.creative.id) : null; if (!d) return "";
  const l = `<ol class="how">${d.mix.map((x) => `<li>${e(amounts(x, b.creative.scale))}</li>`).join("")}</ol>`;
  return b.taste?.rating ? `<details><summary>${e(d.name)}: how you finished it</summary><div class="stack">${l}</div></details>` : `<section class="card stack"><h2>${d.hot ? "Your drink is ready" : "Now mix your drink"}</h2>${l}<p class="small">Then rate the finished drink. Can you still tell which coffee it is?</p></section>`;
}
function tasteView(b) {
  const q = (k) => scaleQ(b, SENSORY.find((s) => s.key === k)), t = b.taste || T0(b), id = bid(b), { changes, expWarn } = b.taste ? E.brewChanges(b) : { changes: [], expWarn: [] };
  return `<div class="stack" style="gap:20px">${mixCard(b)}${resultLine(b)}${!b.timer && b.early == null && !b.guest && !b.creative && !b.summary?.drinkG && DR[b.dripper] && !S.dripperG[b.dripper] ? `<p class="small" style="margin-top:-12px"><a class="il" href="#/settings/gear">Weigh this dripper once</a> to see your drink weight</p>` : ""}
    <div class="stack"><h2>${b.guest ? "Guest brew: how much did they enjoy it?" : "How much did you enjoy it?"}</h2>${rateQ(b)}</div>${q("strength")}${q("balance")}${q("dryness")}${tagsQ(b)}<div><a class="link" href="#/guided/${enc(idOf(b))}/0">Not sure? Go one question at a time</a></div>
    <details ${M.more ? "open" : ""} data-more><summary>More detail</summary><div class="stack" style="gap:18px">${["sweetness", "body", "clarity", "finish", "cooled"].map(q).join("")}${notesQ(b)}<div class="two">${b.guest ? "" : `<label class="f">Coffee<select data-bf="${id}|coffeeId"><option value="">Not chosen</option>${coffees().map((c) => `<option value="${e(c.id)}" ${c.id === b.coffeeId ? "selected" : ""}>${e(c.name || coffeeTitle(c))}</option>`).join("")}</select></label>`}<label class="f">Grind<input data-bf="${id}|grind" value="${e(t.grind)}"></label><label class="f">Water °C<input data-bf="${id}|waterC" inputmode="decimal" value="${e(t.waterC || "")}"></label><label class="f">Drink weight (g)<input data-bf="${id}|drinkG" inputmode="decimal" value="${e(t.drinkG || "")}" placeholder="auto"></label></div><label class="f">Anything different this time?<input data-bf="${id}|changed" value="${e(t.changed)}"></label></div></details>
    ${expWarn.length ? `<div class="note"><span><b>Not a clean comparison.</b> ${e(expWarn.map((c) => `${c.label} ${c.from} → ${c.to}`).join(", "))} changed too.</span></div>` : !b.guest && !b.creative && !b.experiment && changes.length > 1 ? `<div class="note"><span><b>${changes.length} things changed since your last brew:</b> ${e(changes.map((c) => c.key === "plan" ? "the recipe" : `${c.label} ${c.from} → ${c.to}`).join(", "))}. If the cup changed, you can't tell which one did it.</span></div>` : ""}
    <p class="small muted">Answers save as you tap.</p></div>${cta(`<button class="btn pri big" data-act="coach|${id}">${b.coaching ? "See the coach's change" : "Get coaching"}</button>`)}`;
}
const FAULT = { sharp: "Sharp, like lemon", harsh: "Harsh, like burnt toast", watery: "Watery", unsure: "Not sure" };
const needsAsk = (b) => b.taste?.rating <= 5 && !Object.keys(sen(b)).length && !b.taste.fault && !b.taste.notes && !b.coaching;
function coachView(b) {
  const id = bid(b), c = b.coaching;
  if (M.wait?.id === idOf(b)) return `<div class="stack"><p style="font-size:1.125rem"><b>Coaching…</b></p><p class="muted">Usually under a minute. You can leave this page, but keep the app open.</p><button class="btn" data-act="coachstop">Stop</button></div>`;
  if (!b.taste?.rating) return `<div class="stack"><p>Rate the cup first. The coach reads your taste before the numbers.</p>${lnk(`brewed/${enc(idOf(b))}/taste`, "Rate it", "pri")}</div>`;
  const err = M.coachErr?.id === idOf(b) ? `<p class="bad" role="alert"><b>${e(M.coachErr.text)}</b></p>` : "";
  if (needsAsk(b)) return `<div class="stack"><h2>What was wrong with it?</h2><p>One question before any advice. Pick the closest.</p>${Object.entries(FAULT).map(([k, n]) => `<button class="btn big" data-act="fault|${id}|${k}">${n}</button>`).join("")}</div>`;
  if (!c) return `<div class="stack">${err}${E.store.get(E.KEY_KEY) ? `<p>Claude reads your rating, taste and pours, and gives you one change for the next brew.</p>${cta(`<button class="btn pri big" data-act="coach|${id}">Get coaching</button>`)}` : `<p>Coaching uses your own Claude API key. It stays on this phone.</p>${lnk("settings/coach", "Add your key", "pri")}`}</div>`;
  const nr = c.nextRecipe || {}, bits = [nr.doseG && `${nr.doseG} g`, nr.grind && `grind ${nr.grind}`, nr.waterC && `${nr.waterC} °C`, nr.pourRateGs > 0 && `${nr.pourRateGs} g/s`].filter(Boolean).join(" · "), r = coachedRecipe(b, recipes());
  return `<div class="stack" style="gap:18px">${err}${b.guest || b.creative || b.early != null ? `<p class="small"><b>${b.guest ? "Guest brew" : b.creative ? "Creative drink" : "Stopped early"}:</b> this advice isn't used for your own next brew.</p>` : ""}<h2>${e(c.headline)}</h2><div class="card stack" style="gap:8px"><p class="muted small">Your one change</p><p style="font-size:1.35rem;font-weight:750;line-height:1.2">${e(c.oneChange?.change)}</p><p>${e(c.oneChange?.why)}</p>${c.oneChange?.notice ? `<p class="muted">Notice: ${e(c.oneChange.notice)}</p>` : ""}</div>
    <details><summary>Why the coach says this</summary><div class="stack">${c.wentWell?.length ? `<h3>What went well</h3><ul class="how">${c.wentWell.map((x) => `<li>${e(x)}</li>`).join("")}</ul>` : ""}${c.holdingBack?.length ? `<h3>What's holding you back</h3><ul class="how">${c.holdingBack.map((x) => `<li><b>${e(x.issue)}:</b> ${e(x.detail)}</li>`).join("")}</ul>` : ""}${c.secondary ? `<p><b>Also:</b> ${e(c.secondary)}</p>` : ""}${c.tastingTip ? `<p><b>Tasting tip:</b> ${e(c.tastingTip)}</p>` : ""}${c.filmNext ? `<p class="muted">Film next time: ${e(c.filmNext)}</p>` : ""}</div></details>
    <details><summary>Next recipe</summary><div class="stack"><p class="muted">${e(bits)}</p>${r ? stepList(r) : `<p>${e(nr.plan)}</p>`}${nr.notes ? `<p>${e(nr.notes)}</p>` : ""}</div></details>
    <div class="rowb">${r ? `<button class="btn" data-act="savecoach|${id}">Save as a recipe</button>` : ""}<button class="btn" data-act="coach|${id}|again">Ask again</button></div></div>${cta(b.guest || b.creative || b.early != null || !r ? `<button class="btn pri big" data-go="brew">Done</button>` : `<button class="btn pri big" data-act="again|${id}">Brew again with this change</button>`)}`;
}
/** Weight against the recipe, or pour rate. One series each; touch it to read a value. */
function chart(pts, P, end, which) {
  const W = 358, Ht = which === "w" ? 210 : 120, L = 32, R = 8, Tp = 10, Bm = 22, tm = Math.max(end, 60), top = Math.max(P.at(-1)?.to || 0, ...pts.map((p) => p[1]), 1);
  const y1 = which === "w" ? Math.ceil((top + 10) / 100) * 100 : 10, X = (t) => L + (Math.min(t, tm) / tm) * (W - L - R), Y = (v) => Ht - Bm - (Math.max(0, Math.min(v, y1)) / y1) * (Ht - Tp - Bm);
  const d = which === "w" ? pts : rates(pts), path = (a) => a.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(""), plan = [[0, 0]]; for (const p of P) plan.push([p.at, p.from], [p.end, p.to]); if (P.length) plan.push([tm, P.at(-1).to]);
  const tick = tm > 420 ? 120 : 60;
  return `<svg class="chart" viewBox="0 0 ${W} ${Ht}" role="img" aria-label="${which === "w" ? "Weight over time against the recipe" : "Pour rate over time"}" data-chart="${which}" data-g="${[L, R, Tp, Bm, tm, y1].join()}">${(which === "w" ? [0, 1, 2, 3, 4, 5, 6].map((x) => x * (y1 > 500 ? 200 : 100)) : [0, 5, 10]).filter((v) => v <= y1).map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join("")}${Array.from({ length: Math.floor(tm / tick) + 1 }, (_, i) => i * tick).map((t) => `<text x="${X(t)}" y="${Ht - 5}" text-anchor="${t ? "middle" : "start"}">${mm(t)}</text>`).join("")}${which === "w" ? `<path d="${path(plan)}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/>` : ""}<path d="${path(d)}" fill="none" stroke="var(--water)" stroke-width="2.2" stroke-linejoin="round"/><g class="x" visibility="hidden"><line y1="${Tp}" y2="${Ht - Bm}" stroke="var(--ink)"/><circle r="4.5" fill="var(--water)" stroke="var(--panel)" stroke-width="2"/></g></svg>`;
}
/** Grams a second over about 2 s, from [seconds, grams]. */
const rates = (pts) => pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], z = pts[Math.min(pts.length - 1, i + 1)]; return [p[0], Math.max(0, (z[1] - a[1]) / Math.max(0.1, z[0] - a[0]))]; });
/** The stored curve, one point a second, up to the dripper coming off. */
function curveOf(b) {
  const stop = dryS(b) ?? Infinity, out = []; let t = -1;
  for (const p of smoothed((b.points || []).map((x) => ({ t: x.time, g: x.weight })))) { if (p.t > stop + 0.5) break; if (p.t - t >= 1 || !out.length) { t = p.t; out.push([p.t, p.g]); } }
  const mx = Math.max(0, ...out.map((p) => p[1])); while (out.length > 2 && out.at(-1)[1] < mx - 40) out.pop(); // the dripper coming off isn't part of the brew
  return out;
}
function dataView(b) {
  const s = b.summary || {}, id = bid(b), pts = curveOf(b), P = timelineOf(recipeOf(b, recipes())).pours, d = dryS(b), end = Math.max(d || 0, pts.at(-1)?.[0] || 0), q = s.quality || {};
  const check = [q.baselineSubtracted && `${q.baselineG} g was on the scale before the water, probably the coffee. It isn't counted.`, q.movement?.length && `Movement at ${q.movement.map((m) => mm(m.from)).join(", ")} (stirring, a swirl or a push) isn't counted as water.`, q.spikesRemoved && `${q.spikesRemoved} short bump${q.spikesRemoved > 1 ? "s" : ""} removed.`, b.gaps?.length && `No weight for ${b.gaps.map((g) => `${mm(g.from)}–${mm(g.to)}`).join(", ")}: the scale was disconnected.`, b.curveThinned && "An older brew: its curve is stored in less detail."].filter(Boolean).join(" ");
  const files = `<div id="videoHost" class="borrow"></div><div class="list">${act(`json|${id}`, "Share brew file (.json)", "Recording, tasting and coaching, for Claude Code")}${b.points?.length ? act(`csv|${id}`, "Share curve (.csv)", "") : ""}${act(`ask|delbrew|${id}`, `<span class="bad">Delete this brew</span>`, "")}</div>`;
  if (pts.length < 5) return `<div class="stack" style="gap:18px">${resultLine(b)}<p class="muted">${b.timer ? "No curve or pour rates: they need the scale." : "This older brew kept its summary, not its curve."}</p>${files}</div>`;
  return `<div class="stack" style="gap:18px">${b.early != null ? resultLine(b) : ""}${facts([["Water", `${Math.round(s.finalWeightG ?? 0)} g`], ["Ratio", b.dose ? ratio(s.finalWeightG, b.dose) : "–"], ["Bed dry", d != null ? mm(d) : "–"], ["Drawdown", s.drawdownS != null ? `${Math.round(s.drawdownS)} s` : "–"]])}
    <div><h2>Weight (g)</h2><p class="tip num" data-tip="w">Touch the chart to read it</p>${chart(pts, P, end, "w")}<div class="leg"><span>you</span><span class="p">recipe</span></div></div><div><h2>Pour rate (g/s)</h2><p class="tip num" data-tip="f">&nbsp;</p>${chart(pts, P, end, "f")}</div>
    ${s.pours?.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Pour</th><th>When</th><th>Added</th><th>Rate</th><th>Wobble</th></tr></thead><tbody>${s.pours.map((p) => `<tr><td>${p.n === 1 ? "Bloom" : p.n}</td><td>${p.start}–${p.end}</td><td>${Math.round(p.addedG)} g</td><td>${p.avgRateGs?.toFixed(1)} g/s</td><td>±${p.rateWobbleGs?.toFixed(1)}</td></tr>`).join("")}</tbody></table></div><p class="small muted">Wobble is how much the rate varied within a pour. Lower is steadier.</p>` : ""}${check ? `<p class="small muted">Data check: ${e(check)}</p>` : ""}${files}</div>`;
}

// ------------------------------------------------------------------ sheets
let sheetName = null, sheetFrom;
const scaleBody = () => (linked() ? `<p style="margin-bottom:8px"><b>${e(E.state.link.name)}</b>${isDemo() ? "" : `, battery ${E.state.live.battery ?? "–"} %`} · <span class="num" id="scaleNow"></span></p><div class="list">${act("tare", "Tare", "Set to 0 now")}${act("resettimer", "Reset the scale's timer", "The brew clock is separate")}${togRow("smoothing", E.state.live.smoothing, "Flow smoothing on the scale", "Calmer flow reading on the scale's display")}${act("disconnect", "Disconnect", "")}</div>`
  : `<div class="stack"><button class="btn pri big" data-act="connect" ${hasBt() ? "" : "disabled"}>Connect scale</button><button class="btn" data-act="demo">Try the demo scale</button><p class="muted" id="scaleSay" role="status">${e(/^(Not connected|Demo stopped|Scale disconnected)?$/.test(M.status || "") ? "" : M.status)}</p><p class="muted">Turn the scale on first. If it isn't listed, close the BooKoo app. The demo pours your chosen recipe by itself; delete its brew afterwards.</p></div>`);
const draft = () => { const k = current(); return { dose: String(k.dose), waterC: String(k.waterC), keep: S.keep, grind: S.guest ? "" : String(k.grind || ""), was: S.guest ? "" : String(k.grind || ""), guest: !!S.guest, grinder: S.guest?.grinder || "", ggrind: S.guest?.set || "", gcoffee: S.guest?.coffee || "" }; };
const SHEETS = {
  scale: () => ["Scale", scaleBody()],
  coffee: () => ["Which coffee?", `<div class="list">${coffees().filter((c) => c.status !== "finished").sort((a, b) => (a.status === "sealed") - (b.status === "sealed")).map((c) => `<button class="li" data-act="coffee|${e(c.id)}">${bag(c)}<span class="g"><b>${e(c.name || coffeeTitle(c))}</b><span class="s">${e(beanSub(c))}${c.status === "sealed" ? " · sealed" : ""}</span></span>${c.id === S.coffeeId && !S.guest ? `<span class="r">Selected</span>` : ""}</button>`).join("")}</div><div class="rowb" style="margin-top:14px"><button class="btn" data-act="photo">Add from bag photos</button><button class="btn" data-go="coffeeedit/new">Add by hand</button></div>${S.guest ? `<button class="btn" style="width:100%;margin-top:8px" data-act="endguest">End guest brew</button>` : `<button class="btn" style="width:100%;margin-top:8px" data-act="guestopen">Guest brew: someone else's coffee or kitchen</button>`}`],
  recipe: () => { const s = sug(), cur = current().r, h = H(), used = [...new Set(h.filter((b) => b.coffeeId === S.coffeeId && (b.dripper || "v60") === S.dripper).map((b) => b.recipeId))].map(recipe).filter((r) => r && r.id !== s.r.id), all = recipes().filter((r) => onDripper(r, S.dripper) && r.id !== s.r.id && !used.includes(r)); const row = (r, a) => `<button class="li" data-act="${a || `userecipe|${e(r.id)}`}"><span class="g"><b>${e(r.name)}</b><span class="s">${e(recipeSub(r))}</span></span>${(r.id ? r.id === cur.id : r.name === cur.name) ? `<span class="r">Selected</span>` : ""}</button>`;
    return [`${e(dName(S.dripper))} recipes`, `<h3 style="margin:6px 0">Suggested</h3><div class="list">${row(s.r, "usesuggested")}</div>${used.length ? `<h3 style="margin:18px 0 6px">Brewed with this coffee</h3><div class="list">${used.map((r) => row(r)).join("")}</div>` : ""}${all.length ? `<h3 style="margin:18px 0 6px">All ${e(dName(S.dripper))}</h3><div class="list">${all.map((r) => row(r)).join("")}</div>` : ""}`]; },
  adjust: () => { const a = (M.adj ||= draft()), r = current().r; return ["Adjust this brew", `<form id="adj" class="stack"><p>For the next brew only. It clears once that brew is done.</p><div class="two"><label class="f">Coffee (g)<input data-adj="dose" inputmode="decimal" value="${e(a.dose)}"></label><label class="f">Kettle °C<input data-adj="waterC" inputmode="decimal" value="${e(a.waterC)}"></label></div><div id="dosel" class="stack" style="gap:8px">${doseLine(r, num(a.dose), a.keep, "adjkeep")}</div>
    ${a.guest ? `<div class="two"><label class="f">Their grinder<input data-adj="grinder" value="${e(a.grinder)}" placeholder="name"></label><label class="f">Setting<input data-adj="ggrind" value="${e(a.ggrind)}" placeholder="24 clicks"></label></div>${r.grind ? `<p class="small">The recipe says: ${e(r.grind)}.</p>` : ""}<label class="f">Coffee<input data-adj="gcoffee" value="${e(a.gcoffee)}" placeholder="what they're brewing"></label>` : `<label class="f">Grind (${grinderName()})<input data-adj="grind" value="${e(a.grind)}"></label>${a.bad ? `<div class="note" role="alert"><span><b>“${e(a.bad)}” isn't a K-Ultra number.</b> Those look like 7.6. On someone else's grinder? Make it a guest brew.</span><button type="button" class="btn" data-act="grindguest">Guest brew with ${e(a.bad)}</button></div>` : ""}`}
    ${S.guest ? `<button type="button" class="btn" data-act="endguest">End guest brew</button>` : `<button type="button" class="tog" role="switch" aria-checked="${a.guest}" data-act="adjguest"><span class="g"><b>Guest brew</b><span class="s">Another kitchen or someone else's coffee. Kept out of your results</span></span><i></i></button>`}<button type="button" class="btn pri big" data-act="adjust">Use for this brew</button></form>`]; },
  scaler: (id) => { const r = recipe(id); return ["Scale the recipe", `<div class="stack"><p>${e(r.name)} is for ${r.doseG} g. The pours scale. Times, valve and temperature steps stay.</p><label class="f">New dose (g)<input id="sdose" inputmode="decimal" value="${S.usualDose}"></label><button class="btn pri big" data-act="doscale|${e(id)}">Save scaled copy</button></div>`]; },
  add: () => ["Add", `<div class="list">${act("photo", "Coffee from bag photos", "Front and back. Claude reads the label, you check it")}${act("goto|coffeeedit/new", "Coffee by hand", "")}${act("goto|import", "Recipe from a link", "From Claude Code or a friend")}${act("goto|recipeedit/new", "New recipe", "Build it step by step")}</div>`],
  ask: (k, id) => [({ delcoffee: "Delete this coffee?", delrecipe: "Delete this recipe?", delbrew: "Delete this brew?", xdel: "Discard the experiment?" })[k], `<div class="stack"><p>${{ delcoffee: "Its brews stay in the journal. It's removed from the usual app too.", delrecipe: "Brews made with it stay in the journal. It's removed from the usual app too.", delbrew: "The curve, tasting and coaching go with it, in the usual app too. This can't be undone.", xdel: "The brews stay in the journal." }[k]}</p><button class="btn danger big" data-act="${k}|${e(id || "")}">${k === "xdel" ? "Discard" : "Delete"}</button><button class="btn big" data-act="closesheet">Keep it</button></div>`],
};
function openSheet(n, ...a) { const again = sheetName; if (!again) sheetFrom = document.activeElement; sheetName = [n, ...a]; const [h, b] = SHEETS[n](...a), y = again ? $("#sheet .box")?.scrollTop || 0 : 0; $("#sheet").className = "on"; $("#sheet").innerHTML = `<button class="sh" data-act="closesheet" aria-label="Close" tabindex="-1"></button><div class="box" role="dialog" aria-modal="true" aria-label="${e(h)}"><div class="top"><h2 style="flex:1" tabindex="-1">${h}</h2><button class="icon" data-act="closesheet" aria-label="Close">${I(IC.x)}</button></div>${b}</div>`; $("#sheet .box").scrollTop = y; $("#sheet h2").focus({ preventScroll: true }); }
function closeSheet() { if (!sheetName) return; M.adj = null; sheetName = null; $("#sheet").className = ""; $("#sheet").innerHTML = ""; if (sheetFrom?.isConnected) sheetFrom.focus({ preventScroll: true }); }

// ------------------------------------------------------------------ after a screen is drawn
/** Weighing the beans on the scale: the live number, and what to do about it. */
function weighing(first_) {
  if (first_) { E.startWeigh(); M.weighing = true; M.wg = null; }
  let shown = "";
  M.iv = setInterval(() => {
    const w = E.state.weigh, el = $("#wg"); if (!el) return clearInterval(M.iv); if (!w) return;
    const k = current(), g = E.state.live.grams ?? 0, steady = steadyWeight(w.samples.filter((s) => s.at > w.since + 600)), ad = doseAdvice(steady ?? g, k.dose), d = (steady ?? g) - k.dose, set = (q, t) => { if ($(q).textContent !== t) $(q).textContent = t; };
    M.wg = steady; const tx = g.toFixed(1); if (el.firstChild.textContent !== tx) el.firstChild.textContent = tx;
    $("#wadv").className = steady != null && ad.ok ? "ok" : ""; set("#wadv", g < 1 ? "Add the beans." : steady == null ? "Settling…" : ad.ok ? "✓ On target." : Math.abs(d) > 2 ? `${Math.abs(d).toFixed(1)} g ${d > 0 ? "over" : "under"}. Fine: the water can follow.` : ad.text);
    set("#wuse", steady != null ? `Use ${steady.toFixed(1)} g` : `Skip, I weighed ${k.dose} g`);
    const line = steady != null && !ad.ok ? doseLine(k.r, steady, S.keep, "wkeep") : ""; if (line !== shown) { shown = line; $("#wscale").innerHTML = line; }
  }, 120);
}
const AFTER = {
  setup(n = "1") { if (n === "1" && linked()) weighing(!M.weighing); else if (M.weighing) { M.weighing = false; E.endWeigh(); } if (n === "3") lend("camPanel", $("#camHost")); },
  guided(id, n = "0") { const w = TASTING_STEPS[+n]?.wait; if (!w) return; const key = id + n; if (M.waitKey !== key) { M.waitKey = key; M.waitUntil = Date.now() + w * 1000; } const f = () => { const el = $("#gwait"), left = Math.max(0, (M.waitUntil - Date.now()) / 1000); if (el) el.textContent = left ? `Timer ${mm(left)}, or tap Next when ready` : "Time to taste."; }; f(); M.iv = setInterval(f, 500); },
  settings(p) { if (p === "scale") liveScale(); },
  drill(k) {
    if (!E.state.practice) return go(`practice/${k}`, true);
    const f = () => { const P = E.state.practice, L = E.state.live, g = L.grams ?? 0, fl = Math.max(0, L.flowS ?? 0), set = (q, t) => { const el = $(q); if (el && el.textContent !== t) el.textContent = t; };
      if (!P) { clearInterval(M.iv); const run = E.loadPractice()[0], tip = E.$("practiceResult").querySelector(".recipe-card > div:last-child")?.textContent, ok = run && Date.now() - Date.parse(run.date) < 5000; M.score = { k, head: ok ? `${run.score}/100` : "Not scored", detail: ok ? run.detail : "", tip: ok ? tip || "" : "Not enough of a pour to score. Try again." }; return go(`practice/${k}`, true); }
      const t = P.t ?? 0; if (P.t0 == null) { set("#dA", "Pour when you're ready"); set("#dN", g.toFixed(1)); set("#dB", "The drill starts with the water"); return; }
      if (P.drill === "steady") { set("#dA", `Hold ${P.rate} g/s`); set("#dN", fl.toFixed(1)); set("#dB", `${fl < 0.8 ? "Keep pouring" : fl > P.rate * 1.2 ? "▼ Slower" : fl < P.rate * 0.8 ? "▲ Faster" : "● Steady"} · ${Math.ceil(Math.max(0, DRILLS.steady.durationS - t))} s left`); }
      else if (P.drill === "stop") { const s = P.stopState || { target: DRILLS.stop.targets[0], stops: [] }; set("#dA", s.target ? `Stop at ${s.target} g` : "Done"); set("#dN", g.toFixed(1)); set("#dB", s.stops.map((x) => `${x.target}: ${x.err >= 0 ? "+" : ""}${x.err.toFixed(1)}`).join(" · ") || "grams on the scale"); }
      else { const D = DRILLS.pulse, n = Math.max(0, Math.min(D.count - 1, Math.floor(Math.max(0, t) / D.everyS))); set("#dA", t < 0 ? "Get ready" : `Pulse ${n + 1}: to ${(n + 1) * D.pulseG} g`); set("#dN", t < 0 ? String(Math.ceil(-t)) : g.toFixed(0)); set("#dB", t < 0 ? "seconds" : `${n + 1 < D.count ? "next pulse" : "ends"} in ${Math.ceil((n + 1) * D.everyS - t)} s`); } };
    f(); M.iv = setInterval(f, 100);
  },
  brewed(id, tab) {
    const b = brewBy(id); if (tab !== "data" || !b) return; if (idOf(b) === E.state.lastId && !E.$("videoOut").classList.contains("hidden")) lend("videoOut", $("#videoHost"));
    const pts = curveOf(b), fl = rates(pts), P = timelineOf(recipeOf(b, recipes())).pours;
    for (const sv of $$("[data-chart]")) { const mv = (ev) => { const [L, R, Tp, Bm, tm, y1] = sv.dataset.g.split(",").map(Number), q = sv.getBoundingClientRect(), vb = sv.viewBox.baseVal, t = Math.max(0, Math.min(tm, ((ev.clientX - q.left) / q.width * vb.width - L) / (vb.width - L - R) * tm)); let i = pts.findIndex((p) => p[0] >= t); if (i < 0) i = pts.length - 1;
      const w = sv.dataset.chart === "w", v = (w ? pts : fl)[i][1], at = pts[i][0]; let pl = 0; for (const p of P) pl = at < p.at ? pl : p.from + (p.to - p.from) * Math.min(1, (at - p.at) / Math.max(1, p.end - p.at));
      const X = L + at / tm * (vb.width - L - R), Y = vb.height - Bm - Math.min(v, y1) / y1 * (vb.height - Tp - Bm), gx = $(".x", sv), ln = $("line", gx), ci = $("circle", gx); gx.setAttribute("visibility", "visible"); ln.setAttribute("x1", X); ln.setAttribute("x2", X); ci.setAttribute("cx", X); ci.setAttribute("cy", Y); $(`[data-tip=${sv.dataset.chart}]`).textContent = `${mm(at)}: ${w ? `${v.toFixed(0)} g, recipe ${pl.toFixed(0)} g` : `${v.toFixed(1)} g/s`}`; }; sv.addEventListener("pointermove", mv); sv.addEventListener("pointerdown", mv); }
  },
};
const liveScale = () => { M.iv = setInterval(() => { const el = $("#scaleNow"); if (el) el.textContent = `${(E.state.live.grams ?? 0).toFixed(1)} g now`; }, 200); };

// ------------------------------------------------------------------ actions
const useR = (r) => { if (!S.guest) clearAdj(); if (!onDripper(r, S.dripper)) S.dripper = r.dripper; S.recipeId = r.id; S.drink = null; S.from = null; saveS(); };
async function connect(then) { E.primeAudio(); await E.$("connect").onclick(); if (linked()) { M.timerOnly = false; closeSheet(); then?.(); } else toast(M.status || "Not connected."); }
async function coach(b, again) {
  const id = idOf(b); if (!b.taste?.rating) { toast("Rate the cup first: tap a number from 1 to 10."); scrollTo(0, 0); return; }
  const show = () => (route()[0] === "brewed" && route()[1] === id && route()[2] === "coach" ? render() : go(`brewed/${enc(id)}/coach`));
  if (needsAsk(b) || (b.coaching && !again) || !E.store.get(E.KEY_KEY) || M.wait) { if (M.wait && M.wait.id !== id) toast("The coach is still on another brew."); return show(); }
  flush(); const ctl = new AbortController(); M.wait = { id, ctl }; M.coachErr = null; show();
  try { const c = await E.coachEntry(b, b.guest || b.creative ? { changes: [], expWarn: [] } : E.brewChanges(b), ctl.signal); E.updateHistory(id, { coaching: c }); hist = null; if (route()[1] !== id) toast("Your coaching is ready."); }
  catch (err) { if (!ctl.signal.aborted) M.coachErr = { id, text: err.message }; }
  if (M.wait?.ctl === ctl) M.wait = null; if (route()[1] === id && route()[2] === "coach") render(true);
}
function keepEd() {
  const D = M.ed, f = $("#rf"); if (!D || !f) return;
  for (const el of $$("[data-ed]")) { const [i, k] = el.dataset.ed.split("|"); if (D.rows[i]) D.rows[i][k] = el.value; }
  const o = Object.fromEntries(new FormData(f)); D.f = { name: o.name, dripper: o.dripper, doseG: o.doseG, waterC: o.waterC, grind: o.grind, notes: o.notes }; if ("valve" in o) D.valve = o.valve; D.bypass = o.bypass;
}
function addNew(rs) { E.addRecipes(rs.map((r) => normalizeRecipe(r))); if (!rs.every((r) => recipes().some((x) => x.name === r.name && x.dripper === r.dripper))) return toast("This browser couldn't store it: storage is full."); S.feedDone = [...S.feedDone, ...rs.map((r) => r.key)]; saveS(); render(true); toast(rs.length > 1 ? `Added ${rs.length} recipes to your library.` : `Added: ${rs[0]?.name}`); }
const secs = (s) => { const [m, x] = String(s || "0:00").split(":"); return (+m || 0) * 60 + (+x || 0); };
const skipTog = (d) => () => { const on = !S.skip.includes(d); if (on && S.skip.length >= Object.keys(DR).length - 1) return toast("Keep at least one dripper on."); S.skip = on ? [...S.skip, d] : S.skip.filter((x) => x !== d); saveS(); };
const TOG = { ...Object.fromEntries(Object.keys(DR).map((d) => [`skip-${d}`, skipTog(d)])), tones: () => { E.$("tones").checked = !E.$("tones").checked; E.saveSettings(); }, voice: () => { E.$("speakCues").checked = !E.$("speakCues").checked; E.saveSettings(); }, smoothing: () => { const v = !E.state.live.smoothing; E.$("smoothing").checked = v; E.$("smoothing").onchange({ target: { checked: v } }); E.state.live.smoothing = v; },
  video: () => { const on = !E.$("camOn").checked; E.$("camOn").checked = on; if (route()[0] === "setup" || !on) E.setCamera(on); } };
const ACT = {
  sheet: (...a) => { M.adj = null; openSheet(...a); if (a[0] === "scale" && linked()) { clearInterval(M.iv2); M.iv2 = setInterval(() => { const el = $("#sheet #scaleNow"); if (!el) return clearInterval(M.iv2); el.textContent = `${(E.state.live.grams ?? 0).toFixed(1)} g now`; }, 200); } },
  ask: (...a) => openSheet("ask", ...a), closesheet: closeSheet, goto: (r) => go(r), tog: (k) => { TOG[k](); if (sheetName) openSheet(...sheetName); if (route()[0] === "setup") { const el = $(`[data-act="tog|${k}"]`); el?.setAttribute("aria-checked", String(E.$({ tones: "tones", video: "camOn" }[k]).checked)); } else render(true); },
  connect: () => connect(() => render(true)), connectsetup: () => connect(() => go("setup/1")), demo: () => { E.primeAudio(); E.$("demo").onclick(); M.timerOnly = false; closeSheet(); render(true); toast("Demo scale: it pours your recipe by itself."); }, disconnect: () => { E.state.link?.disconnect(); closeSheet(); }, tare: () => { E.$("tare").onclick(); toast("Tared."); }, resettimer: () => { E.$("reset").onclick(); toast("The scale's timer is reset."); },
  timer: () => { M.timerOnly = true; go("setup/1"); }, setup: () => { M.timerOnly = false; go("setup/1"); }, return: () => E.openScreen(),
  copyurl: async () => { try { await navigator.clipboard.writeText(location.origin + location.pathname + location.search); toast("Link copied. Paste it into Bluefy's address bar."); } catch { toast(location.origin + location.pathname + location.search); } },
  coffee: (id) => { if (S.guest) endGuest(); pick({ coffeeId: id, ...(S.drink ? { dripper: S.dripper, recipeId: S.recipeId, drink: S.drink } : { dripper: startDripper(id) }) }); closeSheet(); render(); }, dripper: (d) => { pick({ dripper: d }); render(true); }, brewcoffee: (id, d) => { if (S.guest) endGuest(); pick({ coffeeId: id, dripper: d || startDripper(id) }); go("brew"); },
  userecipe: (id) => { useR(recipe(id)); closeSheet(); route()[0] === "brew" ? render() : go("brew"); }, usesuggested: () => { pick({ from: S.from }); closeSheet(); render(); },
  doscale: (id) => { const d = num($("#sdose").value); if (!(d >= 5 && d <= 60)) return toast("Pick a dose between 5 and 60 g."); const r0 = recipe(id), r = normalizeRecipe({ ...atDose(r0, d), id: null, createdAt: null, name: `${r0.name.replace(/ · \d+(\.\d)? g$/, "")} · ${d} g`, source: `Scaled: ${r0.source || r0.name}`.slice(0, 60) }); E.addRecipes([r]); const made = recipes().find((x) => x.name === r.name && x.plan === r.plan && x.doseG === r.doseG); closeSheet(); go(`recipe/${enc((made || r).id)}`); toast("Scaled copy saved."); },
  adjust: () => { const a = M.adj, d = num(a.dose), c = num(a.waterC), k = current(); if (!(d >= 5 && d <= 60) || !(c >= 60 && c <= 100)) return toast("Coffee 5 to 60 g, kettle 60 to 100 °C.");
    if (!a.guest && a.grind !== a.was && kuBad(a.grind)) { a.bad = a.grind.trim(); openSheet("adjust"); $("#adj .note").scrollIntoView({ block: "nearest" }); return; }
    if (a.guest) { const own = S.recipeId || k.r.id; startGuest({ grinder: a.grinder.trim(), set: a.ggrind.trim(), coffee: a.gcoffee.trim() }); Object.assign(S, { recipeId: own, doseUser: d, waterC: c, keep: a.keep, grind: null }); }
    else { if (Math.abs(d - k.dose) > 0.04 || S.doseUser) S.doseUser = d; S.keep = a.keep; if (c !== k.waterC || S.waterC) S.waterC = c; if (a.grind !== a.was || S.grind) S.grind = a.grind.replace(",", ".").trim() || null; }
    saveS(); closeSheet(); render(true); },
  adjkeep: () => { M.adj.keep = !M.adj.keep; openSheet("adjust"); }, guestopen: () => { M.adj = { ...draft(), guest: true }; openSheet("adjust"); }, grindguest: () => { const a = M.adj; Object.assign(a, { guest: true, ggrind: a.bad, grind: "", bad: "" }); openSheet("adjust"); }, adjguest: () => { M.adj.guest = !M.adj.guest; openSheet("adjust"); $("[data-act=adjguest]")?.focus({ preventScroll: true }); },
  endguest: () => { endGuest(); closeSheet(); render(); toast("Guest brew ended. Your own plan is back."); }, undoadj: () => { clearAdj(); saveS(); render(true); }, setdose: (d) => { S.doseUser = +d; S.keep = false; saveS(); render(true); },
  wkeep: () => { S.keep = !S.keep; saveS(); }, retare: () => { E.startWeigh(); M.wg = null; },
  usedose: () => { const g = M.wg; if (g) { E.state.doseWeighed = g; if (Math.abs(g - current().dose) > 0.04) S.doseUser = g; saveS(); } go("setup/2", true); }, ready: () => begin(),
  sen: (id, k, v) => { const b = brewBy(id), s = { ...sen(b) }; s[k] === +v ? delete s[k] : (s[k] = +v); taste(b, { sensory: s }); render(true); }, rating: (id, v) => { taste(brewBy(id), { rating: +v }); render(true); },
  grp: (id, g) => { M.og = M.og === g ? null : g; const b = brewBy(id), G = FLAVOUR_GROUPS.find((x) => x.group === g), tg = b.taste?.tags || [], t = g.toLowerCase(); if (M.og && !tg.includes(t) && !G.tags.some((x) => tg.includes(x))) taste(b, { tags: [...tg, t] }); render(true); }, tag: (id, t) => { const b = brewBy(id), tg = b.taste?.tags || []; taste(b, { tags: tg.includes(t) ? tg.filter((x) => x !== t) : [...tg, t] }); render(true); },
  coach: (id, again) => coach(brewBy(id), again), fault: (id, k) => { const b = brewBy(id); taste(b, { fault: FAULT[k] }); if (E.store.get(E.KEY_KEY)) coach(b); else render(); }, coachstop: () => { M.wait?.ctl.abort(); M.wait = null; render(); },
  again: (id) => { const b = brewBy(id); if (S.guest) endGuest(); pick({ coffeeId: b.coffeeId && coffee(b.coffeeId) ? b.coffeeId : null, dripper: b.dripper || "v60", from: id }); go("brew"); toast("Loaded. Everything else stays the same."); },
  savecoach: (id) => { const b = brewBy(id), r = coachedRecipe(b, recipes()), nr = b.coaching.nextRecipe; try { const n = E.addRecipes([normalizeRecipe({ ...r, id: null, createdAt: null, grind: nr.grind || r.grind, grindKU: "", grindAdjust: 0, coffeeId: b.coffeeId, source: "In-app coach", name: `${b.coffeeId ? cName(b) + ": " : ""}${b.coaching.oneChange?.change || r.name}`.slice(0, 80) })]); toast(n ? "Saved in Library, Recipes." : "Already in your recipes."); } catch (err) { toast(err.message); } },
  fd: (d) => { M.filter.d = d; render(true); }, ffit: () => { M.filter.fit = !M.filter.fit; render(true); }, jmore: () => { M.jn = (M.jn || 40) + 60; render(true); },
  share: async (id) => { const r = recipe(id), url = recipeLink(r, location.origin + location.pathname); try { if (navigator.share) { await navigator.share({ title: r.name, text: `Pour-over recipe: ${r.name}`, url }); return; } } catch (err) { if (err?.name === "AbortError") return; } try { await navigator.clipboard.writeText(url); toast("Link copied."); } catch { prompt("Copy this link:", url); } },
  photo: () => { closeSheet(); $("#bagFile").click(); },
  savecoffee: (id) => { const f = Object.fromEntries(new FormData($("#cf"))); for (const k in f) f[k] = f[k].trim(); if (!f.name && !f.roaster) return toast("Give the coffee a name."); const list = coffees(); let c = list.find((x) => x.id === id); if (c) Object.assign(c, f); else { c = { id: `c-${Date.now()}`, status: "open", addedAt: new Date().toISOString(), ...(M.bean || {}), ...f }; list.unshift(c); } if (!E.saveCoffees(list)) return toast("This browser couldn't store it: storage is full."); E.renderCoffeeSelect(); if (!id && !S.guest) pick({ coffeeId: c.id }); M.bean = null; M.beanSay = ""; go(`coffee/${enc(c.id)}`, true); toast(id ? "Saved." : "Saved, and picked for your next brew."); },
  bag: (id, s) => { const list = coffees(), c = list.find((x) => x.id === id); c.status = s; if (s === "open" && !c.opened) c.opened = new Date().toISOString().slice(0, 10); E.saveCoffees(list); E.renderCoffeeSelect(); render(true); },
  delcoffee: (id) => { E.saveCoffees(coffees().filter((c) => c.id !== id)); E.renderCoffeeSelect(); if (S.coffeeId === id) pick({ coffeeId: null }); go("library/coffees", true); }, delrecipe: (id) => { E.saveRecipes(recipes().filter((r) => r.id !== id)); if (S.recipeId === id) pick({}); go("library/recipes", true); }, delbrew: (id) => { flush(); E.saveHistory(E.loadHistory().filter((b) => idOf(b) !== id)); hist = null; go("journal", true); },
  edadd: (k) => { keepEd(); const R = M.ed.rows, at = Math.max(0, ...R.map((x) => Math.max(secs(x.at), secs(x.end)) + 20)), lastG = Math.max(0, ...R.filter((x) => x.kind === "pour").map((x) => num(x.to) || 0)); R.push({ kind: k, at: mm(at), end: k === "pour" ? mm(at + 12) : "", to: k === "pour" ? lastG + 60 : k === "valve" ? "open" : k === "water" ? 75 : "", where: "" }); render(true); }, edrm: (i) => { keepEd(); M.ed.rows.splice(+i, 1); render(true); },
  saverecipe: (id) => { keepEd(); const D = M.ed, f = D.f, src = recipe(id), err = (m) => { $("#rerr").textContent = m; $("#rerr").scrollIntoView({ block: "center" }); }; if (!f.name.trim()) return err("Give the recipe a name.");
    const dose = num(f.doseG), wc = num(f.waterC); if (f.doseG !== "" && !(dose >= 1 && dose <= 100)) return err("Coffee from 1 to 100 g."); if (f.waterC !== "" && !(wc >= 60 && wc <= 100)) return err("Kettle from 60 to 100 °C.");
    try { const same = src && JSON.stringify([f.dripper, { valve: D.valve, bypass: D.bypass || "", rows: D.rows }]) === D.was, body = same ? {} : rowsToRecipe(D, f.dripper, src?.cues); // steps you didn't touch stay exactly as they were
      const sameG = src && f.grind === (src.grind || ""), r = normalizeRecipe({ ...(src || {}), ...body, name: f.name, dripper: f.dripper, doseG: dose, waterC: wc, grind: f.grind, ...(sameG ? {} : { grindKU: "", grindAdjust: 0 }), notes: f.notes, source: src?.source || "Made in the app" }), list = recipes(), i = list.findIndex((x) => x.id === r.id); if (i >= 0) list[i] = r; else list.unshift(r); if (!E.saveRecipes(list)) return err("This browser couldn't store it: storage is full."); M.ed = null; go(`recipe/${enc(r.id)}`, true); toast("Saved. The guide uses exactly these steps."); } catch (x) { err(x.message); } },
  readlink: () => { const m = $("#lnk").value.match(/#recipes?=[\w-]+/); try { const rs = m ? recipesFromHash(m[0]) : []; if (!rs.length) throw new Error("That doesn't look like a recipe link."); M.imp = { rs }; } catch (err) { M.imp = { error: err.message }; } render(); },
  addimp: (use) => { const rs = (M.imp || E.state.imported).rs, n = E.addRecipes(rs), r = recipes().find((x) => x.name === rs[0].name && x.dripper === rs[0].dripper && x.plan === rs[0].plan); M.imp = null; E.state.imported = null; if (use && r) { useR(r); go("brew", true); } else go("library/recipes", true); toast(n ? `Added ${n} to your recipes.` : "Already in your recipes."); },
  newskip: (k) => { S.feedDone = [...S.feedDone, k]; saveS(); render(true); }, newadd: (k) => addNew(feed.filter((r) => r.key === k)), newall: () => addNew(news()),
  usedrink: (id) => { const d = drinkById(id); if (S.drink === id) return go("brew"); let r = baseOf(d); if (!r) return;
    if (!r.id) { E.addRecipes([normalizeRecipe(r)]); r = baseOf(d); if (!r.id) return toast("This browser couldn't store it: storage is full."); }
    useR(r); S.dripper = d.dripper; S.drink = id; saveS(); go("brew"); },
  nodrink: () => { pick({}); render(true); },
  fituse: (k) => { const r = feed.find((x) => x.key === k); if (!r) return; addNew([r]); const mine = recipes().find((x) => x.name === r.name && x.dripper === r.dripper); if (mine) { useR(mine); render(); } },
  xnext: (v) => { E.state.expValue = v; E.saveExperiment(); render(true); }, xdone: () => { E.state.exp.done = true; E.saveExperiment(); render(true); }, xnew: () => ACT.xdel(), xdel: () => { E.state.exp = null; E.state.expValue = null; E.saveExperiment(); closeSheet(); render(); },
  xstart: () => { const f = new FormData($("#xf")), v = parseValues(f.get("vals")), key = f.get("v"); if (v.length < 2) return toast("Enter at least two values, separated by commas."); if (key !== "other" && v.some((x) => !(num(x) > 0))) return toast("Numbers only for this one."); if (S.guest) return toast("End the guest brew first. An experiment needs your own set-up."); const c = coffee(f.get("c")); pick({ coffeeId: c.id, dripper: c.id === S.coffeeId ? S.dripper : startDripper(c.id) }); const k = current(); E.state.exp = { id: new Date().toISOString(), variable: key, values: v, startedAt: new Date().toISOString(), done: false, coffee: coffeeTitle(c), coffeeId: c.id, dripper: S.dripper, base: { recipeId: k.r.id, dose: k.dose, grind: k.grind, waterC: k.waterC, ...(recipe(k.r.id)?.plan === k.r.plan ? {} : { recipeId: null, recipe: k.r }) } }; E.state.expValue = nextValue(E.state.exp, H()); E.saveExperiment(); render(); },
  rate: (v) => { M.rate = +v; render(true); }, drill: (k) => { E.$("drill").value = k; E.$("drillRate").value = String(M.rate); E.startPractice(); if (E.state.practice) go(`drill/${k}`); }, drillstop: (k) => { E.finishPractice(true); go(`practice/${k}`, true); },
  weighdr: (d) => { const g = E.state.live.grams; if (!linked()) return openSheet("scale"); if (!(g > 30)) return toast("Put the dripper with its wet paper on the tared scale first."); S.dripperG[d] = Math.round(g * 10) / 10; saveS(); render(true); toast(`${DR[d]}: ${S.dripperG[d]} g saved.`); }, testtones: () => { E.$("testTones").onclick(); toast("Ticks, pour, stop, faster, slower, valve."); },
  savekey: () => { const v = $("#key").value.trim(); if (!v) return toast("Paste a key first."); if (!E.store.set(E.KEY_KEY, v)) return toast("This browser won't store it."); render(true); toast("Key saved on this phone."); }, forgetkey: () => { E.store.del(E.KEY_KEY); render(true); toast("Key removed from this phone."); },
  backup: async () => { flush(); await E.backupAll(); render(true); $("#bkSay").textContent = E.$("backupStatus").textContent; }, restore: () => $("#restFile").click(), exportcoffees: () => E.$("dlBeans").onclick(),
  json: (id) => { flush(); const b = E.loadHistory().find((x) => idOf(x) === id); E.saveFile(exportFileName({ startedAt: b.date }, "json"), JSON.stringify(b, null, 1)); }, csv: (id) => { const b = brewBy(id); E.saveFile(exportFileName({ startedAt: b.date }, "csv"), toCsv({ points: b.points.map((p) => ({ t: p.time, g: p.weight, flow: p.flowRate ?? 0, ms: p.scaleMs ?? null })) }), "text/csv"); },
};

function wire() {
  root.addEventListener("click", (ev) => {
    const a = ev.target.closest("a[data-replace]"); if (a) { ev.preventDefault(); location.replace(a.getAttribute("href")); return; }
    const g = ev.target.closest("[data-go]"); if (g) return go(g.dataset.go, "replace" in g.dataset);
    const t = ev.target.closest("[data-act]"); if (!t || t.disabled || !root.contains(t)) return; const sel = t.dataset.act, [k, ...x] = sel.split("|"); ACT[k]?.(...x);
    if (!t.isConnected && !sheetName) $(`[data-act="${CSS.escape(sel)}"]`)?.focus({ preventScroll: true }); // keep the keyboard's place after a repaint
  });
  root.addEventListener("input", (ev) => { const t = ev.target; if (t.matches("[data-q]")) { M.filter.q = t.value; $("#rl").innerHTML = recipeRows(); } if (t.dataset.adj && M.adj) { M.adj[t.dataset.adj] = t.value; if (t.dataset.adj === "dose") $("#dosel").innerHTML = doseLine(current().r, num(t.value), M.adj.keep, "adjkeep"); } if (t.dataset.note) taste(brewBy(t.dataset.note), { notes: t.value }); if (t.dataset.dg) { S.dripperG[t.dataset.dg] = num(t.value) || ""; saveS(); } });
  root.addEventListener("change", (ev) => { const t = ev.target, k = t.dataset.chg;
    if (t.name === "dripper" && t.closest("#rf")) { keepEd(); render(true); }
    if (k === "jf") { M.jf = t.value; M.jn = 0; render(true); } if (k === "xv") $("#xvals").placeholder = VARIABLES[t.value].example; if (k === "kalita") { S.kalita = t.value; saveS(); } if (k === "usualDose") { S.usualDose = num(t.value) || 20; saveS(); } if (k === "grinder") { E.$("grinder").value = t.value; E.saveSettings(); } if (k === "profile") E.store.set(E.PROFILE_KEY, (E.$("profile").value = t.value.trim()));
    if (t.dataset.bf) { const [id, f] = t.dataset.bf.split("|"), b = brewBy(id); if (f === "grind" && !b.guest && kuBad(t.value)) { t.value = b.taste?.grind || b.setup?.grind || ""; return toast("That isn't a K-Ultra number, such as 7.6."); } taste(b, { [f]: ["waterC", "drinkG"].includes(f) ? num(t.value) : f === "grind" ? t.value.replace(",", ".").trim() : t.value }); if (f !== "changed") render(true); }
    if (t.id === "restFile") { const f = t.files?.[0]; t.value = ""; if (f) E.restoreFrom(f).then(() => { hist = null; render(true); const el = $("#bkSay"); if (el) el.textContent = E.$("backupStatus").textContent; }); }
    if (t.id === "bagFile") { const fs = [...t.files].slice(0, 3); t.value = ""; if (!fs.length) return; toast("Preparing the photos…"); E.readBag(fs, (text) => { M.beanSay = text; toast(text); }).then((c) => { go("coffeeedit/new"); M.bean = c; setTimeout(() => { M.bean = c; if (route()[0] === "coffeeedit") render(); }, 60); }); } });
  root.addEventListener("toggle", (ev) => { if (ev.target.matches?.("[data-more]")) M.more = ev.target.open; }, true);
  root.addEventListener("submit", (ev) => ev.preventDefault());
  document.addEventListener("keydown", (ev) => { if (!sheetName) return; if (ev.key === "Escape") closeSheet(); if (ev.key === "Tab") { const f = $$("button:not([tabindex='-1']),input,select,textarea,a", $("#sheet")); if (!f.length) return; if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f.at(-1).focus(); } else if (!ev.shiftKey && document.activeElement === f.at(-1)) { ev.preventDefault(); f[0].focus(); } } });
  addEventListener("hashchange", () => { if (/^#(recipes?|profile)=/.test(location.hash)) return; closeSheet(); render(); });
  addEventListener("pagehide", flush); document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
}

export function start(engine) {
  E = engine;
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "shell.css"; document.head.append(css);
  root = document.createElement("div"); root.id = "ui";
  root.innerHTML = `<div id="app" role="main"></div><nav id="tabs" aria-label="Main"></nav><div id="sheet"></div><div id="toast" role="status"></div><input type="file" id="bagFile" accept="image/*" multiple hidden><input type="file" id="restFile" accept="application/json,.json" hidden>`;
  document.body.append(root); document.body.classList.add("ui");
  // first time: start from what the usual app has selected
  let saved = null; try { saved = JSON.parse(E.store.get(UI_KEY)); } catch { /* start fresh */ }
  if (saved) Object.assign(S, saved); else { const b = E.loadHistory()[0], d = E.$("dripper").value; S.coffeeId = E.$("coffeeSel").value || b?.coffeeId || null; S.dripper = DR[d] ? d : "v60"; S.usualDose = Number(E.state.myDose) || 20; if (Number(E.$("dripperG").value) > 0 && DR[d]) S.dripperG[d] = Number(E.$("dripperG").value); }
  if (S.coffeeId && !coffee()) S.coffeeId = null;
  E.state.ui = hooks;
  if (S.before && !E.state.rec) putBack(); // the last brew here was cut short: give the usual app its settings back
  if (/^#(recipes?|profile)=/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search);
  wire();
  const first_ = () => { if (E.state.imported) go("import"); render(); };
  css.onload = css.onerror = first_; loadFeed();
}
