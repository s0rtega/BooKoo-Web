# Voice clips

The spoken cues are recorded clips in `voice/` (AAC .m4a), played like the tones: iPhone's speech synthesis stays silent
in Bluefy while the camera records. `clips.json` lists every clip and its words.

`make_clips.py` makes any clip that's missing with Gemini text-to-speech (voice "Kore"), trimmed of silence by ffmpeg.
It needs a Gemini API key on requests to generativelanguage.googleapis.com. Delete a clip to remake it.
Numbers are spoken barista-style every 5 g ("one twenty", "two oh five"). Check new clips by ear, or have a model
transcribe them: some takes come out with other words.
