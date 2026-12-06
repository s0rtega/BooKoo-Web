import json, sys, base64, urllib.request, subprocess, os
def tts(text, out, model="gemini-3.8-flash-tts", voice="Kore"):
    body = {"contents":[{"parts":[{"text": text}]}],
            "generationConfig":{"responseModalities":["AUDIO"],"speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":voice}}}}}
    req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        data=json.dumps(body).encode(), headers={"Content-Type":"application/json","x-goog-api-key":"dummy"})
    d = json.load(urllib.request.urlopen(req, timeout=120))
    part = d["candidates"][0]["content"]["parts"][0]["inlineData"]
    pcm = base64.b64decode(part["data"])
    rate = int(part["mimeType"].split("rate=")[1].split(";")[0]) if "rate=" in part["mimeType"] else 24000
    raw = out + ".pcm"; open(raw,"wb").write(pcm)
    # trim silence at both ends, mono, AAC in .m4a (plays in <audio> on iPhone)
    subprocess.run(["ffmpeg","-v","error","-y","-f","s16le","-ar",str(rate),"-ac","1","-i",raw,
        "-af","silenceremove=start_periods=1:start_threshold=-55dB,areverse,silenceremove=start_periods=1:start_threshold=-55dB,areverse",
        "-c:a","aac","-b:a","48k",out], check=True)
    os.remove(raw)
if __name__ == "__main__":
    tts(sys.argv[1], sys.argv[2], *(sys.argv[3:]))
