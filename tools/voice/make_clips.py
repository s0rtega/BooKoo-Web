import os, sys, time, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tts import tts
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "voice"); os.makedirs(OUT, exist_ok=True)
ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
def two(n):
    if n < 20: return ONES[n]
    return TENS[n // 10] + ("" if n % 10 == 0 else " " + ONES[n % 10])
def words(g):  # barista style: 45 "forty five", 120 "one twenty", 105 "one oh five", 300 "three hundred"
    if g < 100: return two(g)
    h, r = divmod(g, 100)
    if r == 0: return ONES[h] + " hundred"
    return ONES[h] + " " + ("oh " + ONES[r] if r < 10 else two(r))
clips = {f"n{g}": words(g) for g in range(5, 605, 5)}
clips.update({"n390": "three ninety.", "n560": "five sixty.", "n565": "five sixty-five.", "n580": "five eighty."})
clips.update({
  "bloom": "Bloom.", "next-pour": "Next pour.", "last-pour": "Last pour.",
  "w-spiral-out-and-back": "Spiral out and back.", "w-centre-coin-sized-circles": "Centre, coin-sized circles.",
  "w-spiral-out-finish-in-the-centre": "Spiral out, finish in the centre.", "w-middle-only": "Middle only.",
  "w-centre-circles": "Centre circles.", "w-spiral-out": "Spiral out.", "w-slow-circles": "Slow circles.",
  "w-gentle-swirl": "Then a gentle swirl.",
  "hands-off": "Hands off now. When the coffee bed goes matte, press the Bed dry button.",
  "test": "Voice is working.",
})
json.dump(clips, open(os.path.join(OUT, "clips.json"), "w"), indent=0)
for name, text in clips.items():
    f = os.path.join(OUT, name + ".m4a")
    if os.path.exists(f) and os.path.getsize(f) > 1000: continue
    models = ["gemini-3.8-flash-tts", "gemini-2.5-flash-preview-tts", "gemini-3.1-flash-tts-preview", "gemini-3.8-flash-lite-tts"]
    for attempt in range(12):
        try: tts(text, f, models[attempt % len(models)]); break
        except Exception as e:
            print(name, "retry", attempt, models[attempt % len(models)], e, flush=True); time.sleep(10 if attempt % len(models) else 30)
    time.sleep(1.5)
    print(name, flush=True)
print("DONE")
