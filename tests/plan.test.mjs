import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { suggest, coachedRecipe, recipeOf, atDose, withVariable, editorRows, rowsToRecipe, beanKind, waterOf, guidePlan, feedNews, recommend, beanTraits, altitudeM } from "../plan.js";
import { normalizeRecipe, onDripper, dripperKey } from "../recipes.js";
import { timelineOf } from "../steps.js";

const SW = normalizeRecipe({ id: "sw", name: "Switch: Kasuya New Hybrid (2025)", dripper: "switch", doseG: 20, waterC: 90, plan: "0:10=40,0:40=120,1:15=200,2:00=300",
  steps: [{ start: "0:00", end: "0:10", toG: 40 }, { start: "0:30", end: "0:40", toG: 120 }, { start: "1:05", end: "1:15", toG: 200 }, { start: "1:45", end: "2:00", toG: 300 }],
  cues: [{ at: "0:00", say: "Valve open, bloom to forty" }, { at: "1:20", say: "Cool the kettle to seventy" }, { at: "1:40", say: "Close the valve" }, { at: "2:45", say: "Open the valve" }] });
const V60 = normalizeRecipe({ id: "v", name: "My default V60, paced", dripper: "v60", doseG: 20, waterC: 93, plan: "0:10=45,1:00=150,2:00=300" });
const honey = { id: "c1", process: "Honey" };
const brew = (o) => ({ id: "b" + Math.random(), date: "2026-12-20", coffeeId: "c1", dripper: "v60", recipeId: "v", plan: guidePlan(V60), dose: 20, ...o });
const base = { coffee: honey, recipes: [V60, SW], history: [] };

test("suggestion order: bean match, then last used, then the coach's change, then an experiment", () => {
  assert.equal(suggest({ ...base, dripper: "switch" }).kind, "bean");
  assert.equal(suggest({ ...base, dripper: "v60" }).kind, "usual");
  assert.equal(suggest({ ...base, dripper: "v60", history: [brew({})] }).kind, "last");
  const b = brew({ coaching: { oneChange: { change: "Grind 7.8" }, nextRecipe: { plan: V60.plan, doseG: 20, grind: "7.8", waterC: 94, pourRateGs: 0, notes: "" } } });
  const s = suggest({ ...base, dripper: "v60", history: [b] });
  assert.deepEqual([s.kind, s.r.id, s.grind, s.waterC], ["coach", "v", "7.8", 94]);
  assert.equal(suggest({ ...base, dripper: "v60", history: [brew({}), b] }).kind, "last", "the coach's change has been brewed: the next one waits for this cup");
  assert.equal(suggest({ ...base, dripper: "v60", history: [brew({}), b], from: b.id }).kind, "coach");
  const exp = { id: "x", variable: "grind", values: ["7", "8"], coffeeId: "c1", dripper: "v60", base: { recipeId: "v", dose: 20, grind: "7.6", waterC: 93 } };
  assert.equal(suggest({ ...base, dripper: "v60", history: [b], exp }).kind, "exp");
});
test("guest and unfinished brews never steer the suggestion", () => {
  for (const o of [{ guest: {} }, { early: 60 }]) assert.equal(suggest({ ...base, dripper: "v60", history: [brew(o)] }).kind, "usual");
});
test("an empty app still has something to brew", () => {
  const s = suggest({ coffee: null, dripper: "kalita", recipes: [], history: [] });
  assert.equal(waterOf(s.r), 300);
});
test("bean kinds, in English and Chinese", () => {
  assert.deepEqual(["Washed", "Natural", "Anaerobic natural", "蜜处理", "水洗", "厌氧日晒"].map((process) => beanKind({ process })), ["washed", "natural", "anaerobic", "honey", "washed", "anaerobic"]);
  assert.equal(beanKind({ process: "Washed", roastLevel: "Dark" }), "dark");
});
test("the coach's plan keeps the valve and kettle steps when the pours stay", () => {
  const b = { id: "1", dripper: "switch", recipeId: "sw", plan: guidePlan(SW), dose: 20, coaching: { nextRecipe: { plan: "0:10=50,0:40=130,1:15=210,2:00=300", doseG: 20, waterC: 90 } } };
  const t = timelineOf(coachedRecipe(b, [SW]));
  assert.deepEqual(t.pours.map((p) => p.to), [50, 130, 210, 300]);
  assert.deepEqual(t.items.filter((x) => x.kind === "valve").map((x) => x.to), ["closed", "open"]);
  assert.equal(t.items.find((x) => x.kind === "water").toC, 70);
});
test("a brew whose recipe was deleted keeps its own plan", () => {
  const r = recipeOf({ recipeId: "gone", plan: "0:10=50,1:00=200", dose: 15, dripper: "v60", setup: { recipeName: "Old one" } }, []);
  assert.equal(r.name, "Old one"); assert.equal(waterOf(r), 200);
});
test("dose: the water follows, or stays when you keep it; the saved recipe isn't changed", () => {
  const was = JSON.stringify(SW);
  assert.equal(waterOf(atDose(SW, 16)), 240); assert.equal(waterOf(atDose(SW, 16, true)), 300); assert.equal(atDose(SW, 16).id, "sw");
  assert.equal(timelineOf(atDose(SW, 16)).start.valve, "open");
  assert.equal(JSON.stringify(SW), was);
});
test("bloom and pour-rate experiments change the pours", () => {
  assert.equal(timelineOf(withVariable(SW, "bloom", "60")).pours[0].to, 60);
  assert.equal(timelineOf(withVariable(SW, "pourRate", "4")).pours[1].rate, 4);
});
test("editor: rows out and back give the same steps", () => {
  const ed = editorRows(SW), r = normalizeRecipe({ ...SW, ...rowsToRecipe(ed, "switch", SW.cues) }), a = timelineOf(SW), b = timelineOf(r);
  const shape = (t) => [t.start, t.bypass?.addG, ...t.items.map((x) => [x.kind, x.at, x.end, x.to, x.toC])];
  assert.deepEqual(shape(b), shape(a));
  const by = rowsToRecipe({ ...ed, bypass: "80", rows: [...ed.rows, { kind: "swirl", at: "0:12" }] }, "switch");
  const t = timelineOf(normalizeRecipe({ ...SW, ...by }));
  assert.equal(t.bypass.addG, 80); assert.ok(t.items.some((x) => x.kind === "swirl" && x.at === 12));
});
test("editor: mistakes are explained", () => {
  const p = (at, end, to) => ({ kind: "pour", at, end, to });
  assert.throws(() => rowsToRecipe({ rows: [p("0:10", "0:05", 40)] }, "v60"), /1:30/);
  assert.throws(() => rowsToRecipe({ rows: [p("0:00", "0:10", 40), p("0:30", "0:40", 30)] }, "v60"), /higher/);
  assert.throws(() => rowsToRecipe({ rows: [p("0:00", "0:40", 40), p("0:30", "0:50", 90)] }, "v60"), /overlap/);
});
test("published recipes: only the ones you don't have, and never again once handled", () => {
  const feed = [{ ...SW, key: "a", id: null }, { ...V60, name: "Other name", key: "b" }, { ...V60, name: "New", plan: "0:10=40,1:00=210", key: "c" }];
  const n = feedNews(feed, [SW, V60]);
  assert.deepEqual(n.have, ["a", "b"]); assert.deepEqual(n.fresh.map((r) => r.key), ["c"]);
  assert.deepEqual(feedNews(feed, [], ["a", "b", "c"]).fresh, []);
});
test("the published file is one the app can read", async () => {
  const { readFile } = await import("node:fs/promises");
  const { recipes } = JSON.parse(await readFile(new URL("../recipes.json", import.meta.url), "utf8"));
  assert.ok(recipes.length > 0);
  assert.equal(new Set(recipes.map((r) => r.key)).size, recipes.length);
  for (const r of recipes) { const n = normalizeRecipe(r); assert.equal(n.name, r.name); assert.equal(n.steps?.length || 0, r.steps?.length || 0, r.name); assert.ok(waterOf(n) > 0); }
});

const feed = JSON.parse(readFileSync(new URL("../recipes.json", import.meta.url))).recipes.map((r) => normalizeRecipe({ ...r, id: r.key }));
test("every kind of bean has a published recipe on every dripper, except dark on the Alpha", () => {
  for (const [bean, c] of Object.entries({ washed: { process: "Washed" }, natural: { process: "Natural" }, honey: { process: "Honey" }, anaerobic: { process: "Anaerobic natural" }, medium: { roastLevel: "medium" }, dark: { roastLevel: "dark" } }))
    for (const dripper of ["v60", "switch", "kalita", "alpha"]) {
      const s = suggest({ coffee: { id: "c", ...c }, dripper, recipes: feed, history: [], kalita: "185" });
      assert.equal(s.r.dripper, dripper);
      assert.equal(s.kind, bean === "dark" && dripper === "alpha" ? "usual" : "bean", `${bean} on ${dripper}`);
      assert.doesNotMatch(s.r.name, /155/);
    }
});
test("the Alpha uses V60 recipes that name it, with the kettle set for the bean, and small doses", () => {
  assert.equal(dripperKey("Hario V60 Alpha 01"), "alpha"); assert.equal(dripperKey("Hario V60 02"), "v60");
  assert.deepEqual(feed.filter((r) => onDripper(r, "alpha")).map((r) => r.id), ["v60/hedrick-one-and-done"]);
  assert.equal(suggest({ coffee: { id: "c", process: "washed" }, dripper: "alpha", recipes: feed, history: [] }).r.waterC, 94);
  const s = suggest({ coffee: null, dripper: "alpha", recipes: [], history: [] }); assert.equal(s.r.doseG, 15); assert.equal(waterOf(s.r), 225);
});
test("best dripper: from the bean, then your own ratings", () => {
  const W = { id: "w", process: "Washed" }, N = { id: "n", process: "Natural" }, top = (coffee, history = [], o = {}) => recommend({ coffee, history, ...o }).map((x) => x.dripper);
  const cup = (coffeeId, dripper, rating, sensory = {}, o = {}) => ({ coffeeId, dripper, taste: { rating, sensory }, ...o });
  assert.equal(top(W)[0], "v60"); assert.equal(top(N)[0], "switch"); assert.equal(top({ id: "d", roastLevel: "dark" }).includes("alpha"), false);
  assert.equal(top(N, [cup("n", "v60", 9)])[0], "v60", "a great cup beats the general rule");
  assert.equal(top(W, [cup("w", "v60", 4)])[0], "alpha", "a poor cup moves on");
  assert.deepEqual(top(W, [cup("w", "v60", 7, { dryness: 4 })]), ["v60", "alpha", "switch", "kalita"], "a dry cup moves the still steep up; one alone doesn't change the dripper");
  assert.equal(top(W, [cup("w", "v60", 2, {}, { guest: {} }), cup("w", "v60", 2, {}, { early: 50 })])[0], "v60", "guest and stopped brews don't count");
  assert.equal(top(W, [cup("x", "kalita", 9), cup("x", "kalita", 9), cup("x", "kalita", 10)], { kindOf: () => "washed" })[0], "kalita", "what works for similar coffees counts");
  assert.equal(top(N, [], { drippers: ["v60", "kalita"] })[0], "v60"); assert.deepEqual(top({ id: "q" }), []); assert.deepEqual(top(null), []);
});

test("a match missing from the library comes from the published recipes, never a general one in disguise", () => {
  const N = { id: "n", process: "Natural" }, valve = feed.filter((r) => /safety valve/.test(r.name)), o = { coffee: N, dripper: "switch", recipes: valve, history: [] };
  const s = suggest({ ...o, published: feed }); assert.equal(s.kind, "bean"); assert.match(s.r.name, /Boen/); assert.equal(s.r.waterC, 96, "the author's temperature stays");
  assert.match(suggest(o).r.name, /safety valve/);
  const r = recommend({ coffee: N, history: [], hasFit: (d) => d !== "switch" }); assert.equal(r[0].dripper, "v60"); assert.match(r.find((x) => x.dripper === "switch").why, /general/);
});
test("altitude: any way a label prints it, and high depends on the distance from the equator", () => {
  assert.deepEqual(["1,900–2,100 masl", "1931-2040", "1600+", "1.900 m", "5,900 ft", "", null, "high"].map(altitudeM), [2000, 1986, 1600, 1900, 1798, null, null, null]);
  const heat = (country, altitude, o = {}) => beanTraits({ process: "Washed", country, altitude, ...o }).heat;
  assert.deepEqual([heat("Kenya", "1500"), heat("Honduras", "1500-1650"), heat("China", "1500"), heat("中国 云南", "1100"), heat("Kenya", "1100"), heat("Kenya", "1900", { roastLevel: "dark" })], [0, 1, 1, 1, -2, 0]);
  assert.equal(suggest({ coffee: { id: "c", process: "Washed", country: "Honduras", altitude: "1600" }, dripper: "alpha", recipes: feed, history: [] }).r.waterC, 95);
});
test("variety and origin nudge the order, and a cup you liked counts more than an untried dripper", () => {
  const top = (c, history = []) => recommend({ coffee: { id: "c", ...c }, history }).map((x) => x.dripper), seven = [{ coffeeId: "c", dripper: "v60", taste: { rating: 7 } }];
  assert.equal(top({ process: "Natural", country: "Colombia" })[0], "switch");
  assert.equal(top({ process: "Natural", country: "Ethiopia", variety: "Gesha 1931" })[0], "v60");
  assert.equal(top({ process: "Honey", variety: "Pacamara", country: "Ecuador" })[0], "switch");
  assert.equal(top({ process: "Natural", country: "Colombia" }, seven)[0], "v60", "a tie goes to what you've brewed");
  assert.equal(top({ country: "Brazil" })[0], "kalita"); assert.equal(top({ variety: "瑰夏" })[0], "v60"); assert.deepEqual(top({ altitude: "1900" }), []);
  assert.deepEqual(beanTraits({ name: "Gesha Village 74110", process: "Natural" }).notes.map((x) => x.text.slice(0, 9)), ["Ethiopian"]);
});
