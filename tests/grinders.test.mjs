// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseKUltra, grinderSetting, kultraDial } from "../grinders.js";

test("K-Ultra notations all read as number.click", () => {
  assert.equal(parseKUltra("7.3"), 7.3);
  assert.equal(parseKUltra("0.8.1"), 8.1);
  assert.equal(parseKUltra("1.0.2"), 10.2);
  assert.equal(parseKUltra("81 clicks"), 8.1);
  assert.equal(parseKUltra("medium-fine"), null);
  assert.equal(parseKUltra("24 on a Comandante"), null);
});

test("a recipe's own number wins; words and drippers give an estimate", () => {
  assert.deepEqual(grinderSetting({ grind: "7.3", dripper: "v60" }), { setting: "7.3", exact: true, why: "from the recipe" });
  assert.equal(grinderSetting({ grind: "coarse", grindKU: "9.2" }).setting, "9.2");
  const mf = grinderSetting({ grind: "medium-fine (not published)", dripper: "origami" });
  assert.equal(mf.setting, "7.5"); assert.equal(mf.exact, false);
  assert.equal(grinderSetting({ grind: "medium-coarse" }).setting, "9.0");
  assert.equal(grinderSetting({ grind: "coarse" }).setting, "9.5");
  assert.equal(grinderSetting({ grind: "very fine (sifted, mostly 400 µm)" }).setting, "7.0");
  assert.equal(grinderSetting({ grind: "", dripper: "chemex" }).setting, "7.5");
});

test("roast nudges an estimate, never a recipe's exact number", () => {
  assert.equal(grinderSetting({ grind: "medium" }, { roastLevel: "Light" }).setting, "7.5");
  assert.equal(grinderSetting({ grind: "medium" }, { roastLevel: "medium-light" }).setting, "8.0");
  assert.equal(grinderSetting({ grind: "medium" }, { roastLevel: "dark" }).setting, "8.5");
  assert.equal(grinderSetting({ grind: "7.3" }, { roastLevel: "light" }).setting, "7.3");
  assert.equal(grinderSetting({ grind: "7.3" }, { grinder: "other" }), null);
});

test("the dial reading", () => {
  assert.equal(kultraDial("8.1"), "number 8, click 1");
  assert.equal(kultraDial("7.0"), "number 7");
  assert.equal(kultraDial("10.2"), "one full turn, then number 0, click 2");
});

test("a scaled recipe's grind adjustment shows in the setting", () => {
  assert.deepEqual(grinderSetting({ grind: "7.3", grindAdjust: 0.3 }), { setting: "7.6", exact: false, why: "from the recipe, +0.3 for the deeper bed" });
  assert.equal(grinderSetting({ grind: "medium-fine", grindAdjust: 0.3 }).setting, "7.8");
});
