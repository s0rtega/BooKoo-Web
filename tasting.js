// How to taste: the guided steps, a beginner's flavour wheel and home training exercises.
// Plain data so the page, the tests and the coach all read the same words.

/**
 * The guided tasting, one step at a time. `show` names what the step reveals in the form:
 * a sensory scale key, "tags", "rating" or "notes".
 */
export const TASTING_STEPS = [
  { title: "Get ready", show: null, wait: 120,
    text: "Pour a little into a small cup or glass and wait 2–3 minutes: very hot coffee numbs the tongue and hides flavour. Have a glass of water nearby and rinse your mouth before you start.",
    tip: "Tasting is a skill you build. Nobody gets it \"right\" at first. Just answer what you notice. Your answers get more precise with practice." },
  { title: "Smell", show: "tags",
    text: "Bring the cup to your nose and take two or three short sniffs. Don't hunt for the bag's tasting notes. Ask yourself one broad question first: does it smell fruity, sweet (caramel, chocolate), nutty, floral, or roasty? Tap the group that fits, then a flavour inside it if one stands out.",
    tip: "Start broad and only go narrower when you're sure. \"Fruity\" is a good answer. \"Red apple\" comes with practice." },
  { title: "Strength", show: "strength",
    text: "Take a sip and slurp it loudly, so it sprays over your whole tongue. Then hold it a moment. Strength is how concentrated it is, not how it tastes. Does it feel watery and thin, or dense and heavy, almost like it needs a splash of water?",
    tip: "Strength depends mostly on the ratio (coffee to water). It's separate from sour or bitter." },
  { title: "Sour or bitter?", show: "balance",
    text: "Sip again. Sour is felt on the sides of the tongue and makes your mouth water, like lemon, unripe fruit or vinegar. Bitter is felt at the back of the tongue and lingers, like dark chocolate, tonic water or grapefruit pith. If neither one stands out and it just tastes pleasant, choose balanced.",
    tip: "Good acidity is bright and juicy, like biting a ripe apple. Sourness that's sharp, thin or salty usually means under-extraction (grind finer or brew hotter). Harsh bitterness usually means over-extraction." },
  { title: "Sweetness", show: "sweetness",
    text: "Sweetness in coffee rarely tastes like sugar. It feels like roundness, softness, ripe fruit, caramel or honey that softens the acidity. Hold the coffee in your mouth: does it feel rounded and soft, or harsh and hollow?",
    tip: "Sweetness is the best sign of a well-extracted cup, and the thing to chase most." },
  { title: "Body", show: "body",
    text: "Press your tongue against the roof of your mouth. Does it feel like water, skimmed milk or whole milk? That weight and texture is body.",
    tip: "V60s with paper filters give a lighter body than a French press. That's normal, not a fault." },
  { title: "Dry finish", show: "dryness",
    text: "Swallow, then rub your tongue over your teeth and gums. Does it feel rough or drying, like strong black tea, red wine or an unripe banana? That's astringency, the dry finish.",
    tip: "A drying finish usually comes from over-extraction or uneven flow (channeling, fines). It's one of the most useful signals for dialling in." },
  { title: "Clarity", show: "clarity",
    text: "Can you pick out separate flavours, as in \"there's something like citrus and then chocolate\"? Or does it all blur together, a bit dusty or muddy?",
    tip: "Clarity comes from even extraction and clean filtering. Lighter roasts and gentler pours usually make clearer cups." },
  { title: "Aftertaste", show: "finish",
    text: "After you swallow, count slowly how many seconds a pleasant flavour stays: under 5 is short, 5–15 medium, over 15 long. If the flavour that stays is unpleasant, note it in the notes.",
    tip: "A long, sweet aftertaste is a sign of a great coffee, well brewed." },
  { title: "Let it cool", show: "cooled", wait: 360,
    text: "Wait 5–10 minutes until the coffee is warm, not hot, then taste it again. Did it get better (sweeter, fruitier) or worse (sourer, harsher)?",
    tip: "Cooling reveals the truth. Flaws hide in heat, and acidity and sweetness both get easier to taste as the cup cools. A cup that stays good when cool was brewed well." },
  { title: "Overall", show: "rating",
    text: "How much did you enjoy it, from 1 to 10? Your own enjoyment is what counts here, not a judge's score. Then add anything else in the notes. You can dictate with the keyboard's microphone.",
    tip: "Write words, even simple ones: \"juicy\", \"flat\", \"like tea\". Over weeks, your notes become your own tasting vocabulary." },
];

/** A beginner's flavour wheel: broad groups first, specific flavours inside. Tags match brewlog.FLAVOUR_TAGS. */
export const FLAVOUR_GROUPS = [
  { group: "Fruity", tags: ["citrus", "berry", "stone fruit", "tropical", "apple / pear", "grape / wine"] },
  { group: "Floral & tea", tags: ["floral", "tea-like"] },
  { group: "Sweet", tags: ["caramel", "honey", "chocolate"] },
  { group: "Nutty & spice", tags: ["nutty", "spice"] },
  { group: "Off-notes", tags: ["fermented", "papery", "roasty", "earthy"] },
];

/** Home training: short exercises with kitchen items, in the order to try them. */
export const TRAINING = [
  { title: "Sour against bitter (10 min)", what: "A glass of water with a squeeze of lemon, and a glass of tonic water (or black tea steeped for 10 minutes).",
    how: "Taste each one and notice where you feel it: sour at the sides of the tongue and makes your mouth water, bitter at the back and lingers. Then taste your coffee and ask which one it is closer to.",
    learn: "The sour ↔ bitter scale, the main dial-in signal." },
  { title: "Sweetness threshold (10 min)", what: "Three glasses of water: plain, with ¼ teaspoon of sugar, and with 1 teaspoon.",
    how: "Taste them in a random order and try to rank them. Then think about how the low-sugar one felt: rounder and softer, not \"sugary\". That is how sweetness shows up in coffee.",
    learn: "Sweetness as roundness, not sugar." },
  { title: "Strength is not taste (one brew)", what: "One cup of coffee, split into two. Add about 20 % hot water to one half.",
    how: "Taste them side by side. The diluted cup is weaker, yet sour and bitter barely change. That's why the form asks about strength separately.",
    learn: "Strength (ratio) is separate from extraction (grind, temperature)." },
  { title: "Body ladder (5 min)", what: "Water, skimmed milk and whole milk.",
    how: "Sip each and press your tongue against the roof of your mouth. Then do the same with your coffee and place it on that ladder.",
    learn: "The body scale." },
  { title: "Dry finish (5 min)", what: "Black tea steeped for 10 minutes, or a slice of unripe banana or apple peel.",
    how: "Notice the rough, drying feeling on your gums and teeth after you swallow. That's astringency, and a dry finish in coffee is the same feeling.",
    learn: "Spotting over-extraction and uneven flow." },
  { title: "Aroma memory (15 min, with a partner)", what: "Small jars or cups with lemon peel, apple, berries, honey, cocoa, roasted nuts, black tea, cinnamon and a flower or tea bag.",
    how: "With your eyes closed, have someone hand you jars to smell and name. Repeat weekly. Most coffee flavour words are these everyday smells.",
    learn: "The vocabulary of the flavour wheel." },
  { title: "Three temperatures (one brew)", what: "One cup of coffee and 15 minutes.",
    how: "Taste it hot, warm (about 5 minutes later) and cool (about 15 minutes later). Write one word each time.",
    learn: "Which flavours appear as it cools, and which flaws hide in the heat." },
  { title: "Side by side (weekend)", what: "Two different coffees brewed the same way, or one coffee brewed two ways.",
    how: "Taste them alternately, rinsing between sips. Differences that are hard to describe alone become obvious side by side.",
    learn: "Fast calibration, the way professionals cup." },
];
