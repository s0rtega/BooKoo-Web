import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DRINKS, amounts, drinksFor, drinkById } from "../drinks.js";
import { normalizeRecipe, recipeWater } from "../recipes.js";
import { good, suggest } from "../plan.js";
import { coffeeStats } from "../coffees.js";
import { experimentRows } from "../brewlog.js";

const feed = JSON.parse(readFileSync(new URL("../recipes.json", import.meta.url))).recipes;

test("every drink's base recipe is published, under the name and dose the drink expects", () => {
  for (const d of DRINKS) {
    const r = feed.find((x) => x.key === d.base); assert.ok(r, d.id);
    assert.deepEqual([normalizeRecipe(r).name, r.dripper, r.doseG], [d.baseName, d.dripper, d.doseG]);
  }
});

test("water, ice in the server and mixer stay near 1:16", () => {
  const g = (list, re) => (list || []).filter((x) => re.test(x)).reduce((a, x) => a + +(x.match(/\{(\d+)\}(?= g (?:of ice|cold))/)?.[1] || 0), 0);
  for (const d of DRINKS) {
    const all = recipeWater(feed.find((x) => x.key === d.base)).waterG + g(d.server, /ice/) + g(d.need, /cold/), ratio = all / d.doseG;
    assert.ok(ratio >= 11 && ratio <= 17, `${d.id} 1:${ratio}`);
  }
});

test("amounts follow the dose", () => {
  assert.equal(amounts("{60} g of ice, {1.5} g"), "60 g of ice, 1.5 g");
  assert.equal(amounts("{100} g ice, {8} g honey, {1} g", 20 / 15), "135 g ice, 10.5 g honey, 1.5 g");
  for (const d of DRINKS) for (const x of [...d.need, ...d.mix, ...(d.first || []), ...(d.server || []), d.filter || ""]) assert.ok(!/[{}]/.test(amounts(x, 0.9)));
});

test("drinks that suit the bean come first, ones to avoid last", () => {
  assert.equal(drinksFor("washed")[0].d.id, "apple"); assert.equal(drinksFor("natural").at(-1).d.id, "apple");
  assert.equal(drinksFor("").length, DRINKS.length); assert.equal(drinkById("nope"), null);
});

test("a creative brew stays out of results, suggestions and experiments", () => {
  const c = { id: "c", process: "washed" }, b = { id: "b", date: "2026-12-31", coffeeId: "c", dripper: "v60", plan: "0:10=30", dose: 15, creative: { id: "apple" }, taste: { rating: 10 }, experiment: { id: "x", value: "7.6" } };
  assert.equal(good(b), false); assert.equal(coffeeStats(c, [b]).avgRating, null);
  assert.notEqual(suggest({ coffee: c, dripper: "v60", recipes: [], history: [b] }).kind, "last");
  assert.equal(experimentRows({ id: "x", values: ["7.6"] }, [b])[0].brews, 0);
});
