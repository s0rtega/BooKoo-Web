// The coach: sends one finished brew (plus your profile and recent brews) to Claude
// and gets back feedback, one change, and the next recipe.
// The API key is the user's own, typed into the app and kept only in this browser.
import { sensoryWords } from "./brewlog.js";
import { LABEL_SCHEMA, LABEL_SYSTEM } from "./coffees.js";

export const SDK_URL = "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.10.0/+esm";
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
- The tasting form separates strength (weak ↔ strong: a ratio/dose question) from extraction (sour ↔ bitter, sweetness, dryness: a grind, temperature, time and agitation question). Use that split to pick the right lever: weak and sour points to under-extraction, strong and balanced to too much coffee for the water, bitter and dry to over-extraction or uneven flow. Flavour tags and "as it cooled" are what the brewer noticed; rely on them more than on a guess.
- Drawdown: totalTime is when the bed went dry (the brewer tapped it) or when the dripper was lifted off; drawdownS is the time from the end of the last pour until then. On a V60 a drawdown of roughly 20–45 s after the final pour is typical; much longer suggests fines clogging the paper, a grind that is too fine or a stall; very short and fast suggests too coarse or channeling. retainedG is water the grounds kept (normally about 2× the dose); drinkG is the coffee in the cup. If these are missing, say the brewer can tap Bed dry and lift the dripper off at the end to get them.
- changesSinceLastBrew lists what changed from the previous brew. If more than one thing changed, say the result can't be pinned on any one of them.
- If the brew is part of an experiment (one variable, several values): while values remain unbrewed and the experiment isn't finished, your one change is simply to brew the next value (experiment.nextValue) with everything else the same; don't introduce a new variable. Once all values are brewed, compare the results table (rating, sweetness, strength, balance, drawdown), say which value wins and how confident that is (one brew per value is weak evidence), and build the next recipe on the winner. experimentNotClean means something besides the variable changed: mention it.
- coffee holds the bag's facts (origin, process, variety, roast date, daysOffRoast, the roaster's tasting notes). Use them: process and roast level shape how the coffee extracts; very fresh coffee (under about a week) blooms hard and can taste sharp; old coffee goes flat. Don't expect the brewer to taste the roaster's notes exactly.
- dripper is the brewer used for this brew (V60, Hario Switch, Kalita Wave…); recipe is the saved recipe they followed, if any. Fit your advice and the next recipe to that dripper (for a Switch, say in notes when the valve is open or closed).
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
export function explainError(Anthropic, err) {
  if (Anthropic && err instanceof Anthropic.AuthenticationError) return "Your API key was rejected. Check it in Coach settings.";
  if (Anthropic && err instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use this model. Check your Console organization.";
  if (Anthropic && err instanceof Anthropic.RateLimitError) return "Rate limited or out of credit. Wait a minute, or check your Console billing.";
  if (Anthropic && err instanceof Anthropic.BadRequestError) return `The request was refused: ${err.message}`;
  if (Anthropic && err instanceof Anthropic.APIConnectionError) return "Couldn't reach Claude. Check your connection and try again.";
  if (Anthropic && err instanceof Anthropic.APIError) return `Claude returned an error (${err.status ?? "?"}): ${err.message}`;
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

let sdk = null;
async function loadSdk() {
  if (!sdk) sdk = (await import(SDK_URL)).default;
  return sdk;
}

/** Ask Claude. Resolves with the coaching object; rejects with an Error whose message is shown to the brewer. */
export async function coachBrew({ apiKey, profile, history, brew, signal }) {
  const c = await callClaude({ apiKey, system: SYSTEM, content: buildCoachMessage({ profile, history, brew }),
    schema: COACH_SCHEMA, effort: "medium", maxTokens: 16000, signal });
  return { ...c, at: new Date().toISOString() };
}

async function callClaude({ apiKey, system, content, schema, effort, maxTokens, signal }) {
  let Anthropic;
  try { Anthropic = await loadSdk(); }
  catch { throw new Error("Couldn't load the Claude library. Check your connection and try again."); }
  // The key is the brewer's own, on their own device: that is the case this option exists for.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  let msg;
  try {
    msg = await client.beta.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort, format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content }],
    }, { signal });
  } catch (err) {
    if (err?.name === "AbortError" || err instanceof Anthropic.APIUserAbortError) throw new Error("Stopped.");
    throw new Error(explainError(Anthropic, err));
  }
  if (msg.stop_reason === "refusal") throw new Error("Claude declined this request. Try rewording, or another photo.");
  if (msg.stop_reason === "max_tokens") throw new Error("The reply was cut off. Try again.");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let c;
  try { c = JSON.parse(text); } catch { throw new Error("The reply came back in a shape the app couldn't read. Try again."); }
  return { ...c, model: msg.model };
}
