// Creative drinks with a pour-over base (Library, Creative). A light roast fades in a mixed drink because it's diluted, so
// each base is brewed short, and its ice and mixer count as brew water: about 16 g of everything to 1 g of coffee.
// base: the recipe's key in recipes.json. Numbers in {braces} are grams for that recipe's own dose, and follow the dose brewed.
const SWITCH = { base: "creative/switch-strong-iced-base", baseName: "Creative: Switch strong iced base, for mixing", dripper: "switch", doseG: 20 };
const V60_ICED = { base: "creative/v60-375-iced", baseName: "Creative: V60 iced 3-7-5, for mixing or on its own", dripper: "v60", doseG: 15 };

export const DRINKS = [
  { id: "apple", name: "Apple-water V60", hot: true, base: "creative/v60-apple-water", baseName: "Creative: V60 brewed with apple water, washed light", dripper: "v60", doseG: 15,
    line: "Brewed with water an apple was boiled in. Closest to a normal cup.",
    need: ["1 apple", "A pot"],
    first: ["Dice the apple. Boil it in the pot with {350} g of water for 3 minutes, no longer.", "Strain it, let it cool to 91 °C, then pour it into your clean kettle. Don't heat it in there: the sugar can burn on."],
    kettle: "Use the apple water. Rinse the paper with plain hot water.",
    mix: ["Nothing to add: it's ready.", "Rinse the kettle with plain water."],
    suits: ["washed"], suitText: "A clean, light washed coffee.", avoid: ["natural", "anaerobic"], avoidText: "A fruity or fermented coffee can end up tasting mostly of apple.",
    from: "Qianjie Coffee tested it and liked it with a washed Yirgacheffe." },
  { id: "tonic", name: "Coffee tonic", ...SWITCH,
    line: "Cold, bitter-sweet and sparkling.",
    need: ["{100} g cold tonic water", "Ice", "Orange or lemon peel"],
    server: ["{60} g of ice in the server."],
    mix: ["Swirl until the ice in the server melts. Taste a sip.", "Big ice in a tall glass, then {100} g of cold tonic.", "Pour the coffee on slowly. Squeeze the peel over it."],
    suits: ["natural", "washed"], suitText: "A light natural with ripe fruit.",
    from: "De'Longhi uses a light natural, with equal parts filter coffee and tonic. Less tonic here, our estimate, so the coffee stays in front." },
  { id: "coconut", name: "Coconut water coffee", ...SWITCH,
    line: "Soft, lightly sweet, no added sugar.",
    need: ["{100} g cold unsweetened coconut water", "Ice"],
    server: ["{60} g of ice in the server."],
    mix: ["Swirl until the ice in the server melts. Taste a sip.", "Big ice in a glass, then half the coconut water: {50} g.", "Add the coffee, taste, then add the rest if you still taste the coffee clearly."],
    suits: ["natural", "anaerobic"], suitText: "A fruity natural or anaerobic.",
    from: "A known drink, usually made with espresso. The amounts are our estimate." },
  { id: "orange", name: "Orange and honey", ...SWITCH,
    line: "Bright and sweet.",
    need: ["Half an orange", "{10} g honey", "Ice"],
    server: ["{10} g of honey in the server, then {60} g of ice on top."],
    mix: ["Stir until the honey and ice are gone. Taste a sip.", "Squeeze in a quarter of an orange and taste again. Add a second quarter if it needs it.", "Pour over big ice. Rub the peel around the rim."],
    suits: ["honey", "natural"], suitText: "A honey-process or natural coffee.",
    from: "After Pull & Pour Coffee's smoked orange honey cold brew, with less honey and no smoke. The amounts are our estimate." },
  { id: "hibiscus", name: "Hibiscus honey pour-over", ...V60_ICED,
    line: "Red, tart and floral.",
    need: ["{1} g dried hibiscus (洛神花)", "{8} g honey", "Ice"],
    server: ["{100} g of ice in the server."],
    filter: "Honey, {8} g, into the wet paper. Coffee over it, bed level. Then {1} g of dried hibiscus on top.",
    mix: ["Swirl until the ice in the server melts.", "Pour over fresh ice and taste. Too sour: stir in a little more honey."],
    suits: ["natural", "anaerobic"], suitText: "A fruity natural.",
    from: "After Pull & Pour Coffee's reel, which gives no amounts, so these are our estimate. The reel uses a flat-bottom dripper. Hibiscus is very sour, and it can slow the water." },
];

export const drinkById = (id) => DRINKS.find((d) => d.id === id) || null;

/** The text with its {grams} at this scale (1 = the recipe's own dose). Kitchen numbers: whole 5 g from 20 g up, half grams below. */
export const amounts = (text, scale = 1) => String(text).replace(/\{([\d.]+)\}/g, (_, n) => {
  const g = n * (scale > 0 ? scale : 1); return String(scale === 1 ? +n : g >= 20 ? Math.round(g / 5) * 5 : Math.max(0.5, Math.round(g * 2) / 2)); });

/** The drinks for a kind of bean ("washed", "natural"...): the ones that suit it first, the ones to avoid last. */
export function drinksFor(kind) {
  const rank = (d) => (d.suits.includes(kind) ? 0 : d.avoid?.includes(kind) ? 2 : 1);
  return DRINKS.map((d) => ({ d, fit: rank(d) })).sort((a, b) => a.fit - b.fit);
}
