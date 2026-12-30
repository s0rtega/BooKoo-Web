// The coach: sends one finished brew (plus your profile and recent brews) to Claude
// and gets back feedback, one change, and the next recipe.
// The API key is the user's own, typed into the app and kept only in this browser.
import { sensoryWords } from "./brewlog.js";
import { LABEL_SCHEMA, LABEL_SYSTEM } from "./coffees.js";

export const MODEL = "claude-opus-5-5";
export const DEFAULT_PLAN = "0:45=45,1:15=120,1:45=180,2:15=230,3:30=300";

const str = { type: "string" };
// Structured output: the reply is guaranteed to match this shape.
export const COACH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "wentWell", "holdingBack", "oneChange", "secondary", "nextRecipe", "cues", "filmNext", "tastingTip"],
  properties: {
    headline: str,
    wentWell: { type: "array", items: str },
    holdingBack: { type: "array", items: { type: "object", additionalProperties: false, required: ["issue", "detail"],
      properties: { issue: str, detail: str } } },
    oneChange: { type: "object", additionalProperties: false, required: ["change", "why", "notice"],
      properties: { change: str, why: str, notice: str } },
    secondary: str,
    nextRecipe: { type: "object", additionalProperties: false, required: ["plan", "doseG", "grind", "waterC", "pourRateGs", "notes"],
      properties: { plan: str, doseG: { type: "number" }, grind: str, waterC: { type: "number" }, pourRateGs: { type: "number" }, notes: str } },
    cues: { type: "array", items: { type: "object", additionalProperties: false, required: ["at", "say"],
      properties: { at: str, say: str } } },
    filmNext: str,
    tastingTip: str,
  },
};

export const SYSTEM = `You are a warm, knowledgeable and honest pour-over coach. The brewer wants to get better, not to be flattered.
- Separate what the scale data shows from what you infer, and explain the mechanism behind each point (extraction, agitation, bypass, fines migration, bed depth, temperature).
- Taste is the judge: read the rating and taste notes first, and tie every point back to the cup.
- End with ONE change for the next brew (at most one small secondary). Changing several variables at once teaches nothing.
- Compare with the recent brews when it helps, and name real progress.
- The scale weighs water poured, not water drained: you cannot see the drawdown, stalls or where the stream landed, so don't claim to. Suggest what to film if that would settle a question.
- Reply in the language of the taste notes (English if there are none). Keep each item short enough to read on a phone at the counter.
- The recipe plan is comma-separated checkpoints "m:ss=cumulative grams", meaning "be at this weight by this time". The next recipe changes only what your one change says; keep everything else as it was.
- Cues are spoken aloud while pouring, at the given time: a few words each, one per stage.
- Pour rate is the scale's grams per second while water is going in. rateWobbleGs is how much it varied within a pour (lower is steadier) and onTargetPct is the share of the pour spent within ±20 % of the brewer's target rate. A steady, gentle rate means even agitation; surges dig into the bed and bypass. pourRateGs in the next recipe is the target rate to aim for (keep the current one unless your one change is about pouring; 0 means no target).
- scale holds the measured brew, already cleaned. scale.quality says what the cleaning did: spikesRemoved (short bumps from a kettle or hand touching the dripper, not water); movement (stretches in seconds where stirring, a swirl or a push moved the reading: bridged with a straight line, so don't read pour rates there); baselineSubtracted with baselineG and setupS (the recording began setupS seconds before the first water with baselineG grams, usually the coffee, already on the scale: all times are from the first water and all weights are water only); liftAt (when the dripper came off). Use scale.finalWeightG and scale.ratio as the true water and ratio. When baselineSubtracted is true, the brewer watched a display that included those grams and a clock that started early: say so plainly (they poured about baselineG less water than they read, and each pour was setupS seconds earlier relative to the water than they think), and make the set-up (coffee in, level, tare, then pour) the one change if it distorted the brew.
- Strength and extraction are different levers. A cup that tastes weak at a ratio of 1:15 or stronger (1:14, 1:13…) is under-extracted, not under-dosed: fix it with grind (finer), contact time or temperature, never by adding coffee. Only suggest more coffee when the measured ratio is weaker than about 1:16 and the cup is otherwise balanced and sweet. Never suggest a dose that takes the ratio stronger than 1:13.
- Exactly one change per brew: if you name a second, it must be small and clearly secondary.
- nextRecipe.grind is the grinder setting only, as on the dial (for the 1Zpresso K-Ultra a number such as "7.0"); write "" to keep the current setting. Never write sentences there.
- The tasting form separates strength (weak ↔ strong: a ratio/dose question) from extraction (sour ↔ bitter, sweetness, dryness: a grind, temperature, time and agitation question). Use that split to pick the right lever: weak and sour points to under-extraction, strong and balanced to too much coffee for the water, bitter and dry to over-extraction or uneven flow. Flavour tags and "as it cooled" are what the brewer noticed; rely on them more than on a guess.
- Drawdown: totalTime is when the bed went dry (the brewer tapped it) or when the dripper was lifted off; drawdownS is the time from the end of the last pour until then. On a V60 a drawdown of roughly 20–45 s after the final pour is typical; much longer suggests fines clogging the paper, a grind that is too fine or a stall; very short and fast suggests too coarse or channeling. retainedG is water the grounds kept (normally about 2× the dose); drinkG is the coffee in the cup. If these are missing, say the brewer can tap Bed dry and lift the dripper off at the end to get them.
- changesSinceLastBrew lists what changed from the previous brew. If more than one thing changed, say the result can't be pinned on any one of them.
- If the brew is part of an experiment (one variable, several values): while values remain unbrewed and the experiment isn't finished, your one change is simply to brew the next value (experiment.nextValue) with everything else the same; don't introduce a new variable. Once all values are brewed, compare the results table (rating, sweetness, strength, balance, drawdown), say which value wins and how confident that is (one brew per value is weak evidence), and build the next recipe on the winner. experimentNotClean means something besides the variable changed: mention it.
- coffee holds the bag's facts (origin, process, variety, roast date, daysOffRoast, the roaster's tasting notes). Use them: process and roast level shape how the coffee extracts; very fresh coffee (under about a week) blooms hard and can taste sharp; old coffee goes flat. Don't expect the brewer to taste the roaster's notes exactly.
- dripper is the brewer used for this brew (V60, Hario Switch, Kalita Wave…); recipe is the saved recipe they followed, if any. Fit your advice and the next recipe to that dripper (for a Switch, say in notes when the valve is open or closed; a V60 Alpha 01 is a small cone whose paper lies flat on the wall, so keep the dose around 12–15 g).
- The brewer is learning to taste and has had no sensory training. tastingTip is one short, friendly coaching point on tasting itself, based on their answers this time: what to pay attention to next time, a simple kitchen exercise when a scale seems confusing (lemon water against tonic for sour against bitter, sugar water for sweetness, skimmed against whole milk for body, over-steeped black tea for dryness), or how their notes relate to the roaster's. If their answers contradict each other (say "very sour" and "very bitter"), gently explain the difference. Never make them feel wrong.`;

/** The user message: profile, recent brews, and this brew. Pure, so it can be tested. */
export function buildCoachMessage({ profile, history, brew }) {
  return `BREWER PROFILE (gear, default recipe, preferences, coach notes):
${(profile || "").trim() || `Not set. Assume a Hario V60 02, a 1Zpresso K-Ultra grinder (settings like 7.3, ~20 µm per click), light roasts, 20 g to 300 g at 93 °C, plan ${DEFAULT_PLAN}.`}

RECENT BREWS (newest first):
${history.length ? JSON.stringify(history) : "None yet: this is the first coached brew."}

THIS BREW:
${JSON.stringify(brew)}`;
}

/** A short history entry for the prompt, from a stored brew. */
export function historyEntry(b) {
  const t = b.taste || {};
  return {
    date: (b.date || "").slice(0, 10), coffee: t.coffee || b.name || "", grind: t.grind || "", waterC: t.waterC ?? null,
    dose: b.dose ?? null, rating: t.rating ?? null, notes: t.notes || "", changed: t.changed || "",
    finalG: b.summary?.finalWeightG ?? null, bloom: b.summary?.bloom ?? null, lastPourEnd: b.summary?.lastPourEnd ?? null,
    plan: b.plan || "", coachChange: b.coaching?.oneChange?.change || "",
    sensory: sensoryWords(t.sensory), tags: t.tags || [],
    totalTime: b.summary?.totalTime ?? null, drawdownS: b.summary?.drawdownS ?? null, drinkG: b.summary?.drinkG ?? null,
    retainedG: b.summary?.retainedG ?? null,
    ...(b.experiment ? { experiment: `${b.experiment.variable} = ${b.experiment.value}` } : {}),
    ...(b.dripper ? { dripper: b.dripper } : {}),
  };
}

/** Turn an SDK or network error into a sentence the brewer can act on. */
/**
 * A message for the brewer from a failed call. `status` is the HTTP status (null for a network failure),
 * `apiMessage` the API's own error text, `err` a thrown error when there is no response.
 */
export function explainError(status, err, apiMessage = "") {
  if (status === 401) return "Your API key was rejected. Check it in Coach settings.";
  if (status === 403) return "This API key isn't allowed to use this model. Check your Console organization.";
  if (status === 429) return "Rate limited or out of credit. Wait a minute, or check your Console billing.";
  if (status === 529) return "Claude is overloaded right now. Try again in a minute.";
  if (status === 400 || status === 413) return `The request was refused: ${apiMessage || "bad request"}`;
  if (status) return `Claude returned an error (${status})${apiMessage ? `: ${apiMessage}` : ""}`;
  if (err instanceof TypeError) return "Couldn't reach Claude. Check your connection and try again.";
  return err?.message || String(err);
}

/** Ask Claude to read one or two photos of a coffee bag. images: [{data (base64 JPEG)}]. Resolves with LABEL_SCHEMA's fields. */
export async function readBeanLabel({ apiKey, images, profile, signal }) {
  const content = [
    ...images.map((im) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: im.data } })),
    { type: "text", text: `Read this coffee bag.\n\nBREWER PROFILE:\n${(profile || "").trim() || "Hario V60 02, 1Zpresso K-Ultra, light roasts, 20 g to 300 g."}` },
  ];
  return callClaude({ apiKey, system: LABEL_SYSTEM, content, schema: LABEL_SCHEMA, effort: "low", maxTokens: 4000, signal });
}

/** Ask Claude. Resolves with the coaching object; rejects with an Error whose message is shown to the brewer. */
export async function coachBrew({ apiKey, profile, history, brew, signal }) {
  const c = await callClaude({ apiKey, system: SYSTEM, content: buildCoachMessage({ profile, history, brew }),
    schema: COACH_SCHEMA, effort: "medium", maxTokens: 16000, signal });
  return { ...c, at: new Date().toISOString() };
}

const API_URL = "https://api.anthropic.com/v1/messages";
export const API_VERSION = "2026-10-21";

/** The request the browser sends: the Messages API, called directly (no third-party library on the page). */
export function claudeRequest({ apiKey, system, content, schema, effort, maxTokens }) {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": API_VERSION,
      "anthropic-beta": "server-side-fallback-2026-07-01",
      // The key is the brewer's own, on their own device: that is the case this header exists for.
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: MODEL, max_tokens: maxTokens, fallbacks: "default",
      output_config: { effort, format: { type: "json_schema", schema } },
      system, messages: [{ role: "user", content }],
    }),
  };
}

const RETRY = new Set([408, 409, 429, 500, 502, 503, 504, 529]);
async function callClaude({ apiKey, system, content, schema, effort, maxTokens, signal }) {
  const req = { ...claudeRequest({ apiKey, system, content, schema, effort, maxTokens }), signal, referrerPolicy: "no-referrer" };
  let res;
  for (let attempt = 0; ; attempt++) {
    try { res = await fetch(API_URL, req); }
    catch (err) {
      if (err?.name === "AbortError") throw new Error("Stopped.");
      throw new Error(explainError(null, err));
    }
    if (res.ok || !RETRY.has(res.status) || attempt >= 2) break;
    const wait = Math.min(20, Number(res.headers.get("retry-after")) || 2 * (attempt + 1));
    await new Promise((ok, no) => {
      const t = setTimeout(ok, wait * 1000);
      signal?.addEventListener("abort", () => { clearTimeout(t); no(new Error("Stopped.")); }, { once: true });
    });
  }
  let msg;
  try { msg = await res.json(); } catch { msg = null; }
  if (!res.ok) throw new Error(explainError(res.status, null, msg?.error?.message || ""));
  if (!msg) throw new Error("The reply came back in a shape the app couldn't read. Try again.");
  if (msg.stop_reason === "refusal") throw new Error("Claude declined this request. Try rewording, or another photo.");
  if (msg.stop_reason === "max_tokens") throw new Error("The reply was cut off. Try again.");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let c;
  try { c = JSON.parse(text); } catch { throw new Error("The reply came back in a shape the app couldn't read. Try again."); }
  return { ...c, model: msg.model };
}
