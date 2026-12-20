"""Builds the spoken audio for every game.

Reads voice/phrases.json ({"en": [...], "ru": [...], "uz": [...]}), makes one small MP3 per
phrase with Microsoft's neural voices (edge-tts), and writes voice/<lang>/<id>.mp3 plus
voice/index.js, the list of phrases that have audio. Phrases already made are kept.
Run it after changing phrases.json:  python3 voice/make_voice.py  (needs edge-tts and ffmpeg).
"""
import asyncio, json, os, re, subprocess, sys, tempfile
import edge_tts

ROOT = os.path.dirname(os.path.abspath(__file__))
VOICES = {
    "en": ("en-US-AvaNeural", "-8%", "+0Hz"),
    "ru": ("ru-RU-SvetlanaNeural", "-8%", "+0Hz"),
    "uz": ("uz-UZ-MadinaNeural", "-8%", "+0Hz"),
}
# a voice for phrases the main one keeps refusing (the ru-RU service drops many requests)
SPARE = {"ru": ("en-US-AvaMultilingualNeural", "-8%", "+0Hz")}
PROXY = os.environ.get("HTTPS_PROXY") or None
TRIES = 1
ROUNDS = int(os.environ.get("ROUNDS", 6))
VERSION = "1"  # bump to remake every file


def norm(t):
    return re.sub(r"\s+", " ", t).strip()


def fnv(s):
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return format(h, "08x")


def tts_text(lang, t):
    if lang == "uz":
        # Uzbek letters o' and g' and the hard sign, written the standard way
        t = re.sub(r"([OoGg])['‘’`ʼ]", "\\1ʻ", t)
        t = re.sub(r"['‘’`]", "ʼ", t)
    return t


async def make(lang, text, out, spare=False):
    voice, rate, pitch = (SPARE if spare else VOICES)[lang]
    with tempfile.TemporaryDirectory() as d:
        raw = os.path.join(d, "raw.mp3")
        for attempt in range(TRIES):
            try:
                await edge_tts.Communicate(tts_text(lang, text), voice, rate=rate, pitch=pitch, proxy=PROXY).save(raw)
                if os.path.getsize(raw) > 0:
                    break
            except Exception as e:  # network hiccup: try again
                pass
            await asyncio.sleep(1)
        else:
            print("FAILED", lang, text, file=sys.stderr); return
        # trim silence at both ends, keep a short tail, small mono 32 kbps file
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", raw, "-af",
                        "silenceremove=start_periods=1:start_threshold=-50dB,areverse,"
                        "silenceremove=start_periods=1:start_threshold=-50dB,areverse,apad=pad_dur=0.08",
                        "-ac", "1", "-ar", "24000", "-b:a", "32k", out], check=True)


async def main():
    phrases = json.load(open(os.path.join(ROOT, "phrases.json"), encoding="utf-8"))
    index = {}
    jobs = []
    for lang, items in phrases.items():
        os.makedirs(os.path.join(ROOT, lang), exist_ok=True)
        ids = {}
        for t in items:
            t = norm(t)
            if t:
                ids[fnv(lang + "|" + t)] = t
        index[lang] = sorted(ids)
        stamp = os.path.join(ROOT, lang, "version.txt")
        fresh = open(stamp).read().strip() != VERSION if os.path.exists(stamp) else True
        for f in os.listdir(os.path.join(ROOT, lang)):
            if f.endswith(".mp3") and (fresh or f[:-4] not in ids):
                os.remove(os.path.join(ROOT, lang, f))
        for h, t in ids.items():
            out = os.path.join(ROOT, lang, h + ".mp3")
            if not os.path.exists(out):
                jobs.append((lang, t, out))
        open(stamp, "w").write(VERSION)
    print("making", len(jobs), "clips")
    # the Russian voice often drops a request and works a minute later, so go round several times
    for rnd in range(0 if "--index-only" in sys.argv else ROUNDS):
        todo = [j for j in reversed(jobs) if not os.path.exists(j[2])]  # Uzbek first
        if not todo:
            break
        print("round", rnd + 1, "left", len(todo), flush=True)
        for lang, t, out in todo:
            await make(lang, t, out)
    for lang, t, out in jobs:
        if not os.path.exists(out) and lang in SPARE:
            await make(lang, t, out, spare=True)
    # only list clips that really exist (a phrase that failed is read by the device's voice)
    have = lambda l, h: os.path.exists(os.path.join(ROOT, l, h + ".mp3"))
    index = {l: [h for h in hs if have(l, h)] for l, hs in index.items()}
    print("recorded", {l: len(v) for l, v in index.items()}, "of", {l: len(v) for l, v in phrases.items()})
    with open(os.path.join(ROOT, "index.js"), "w", encoding="utf-8") as f:
        f.write("/* made by voice/make_voice.py: ids of the phrases that have a recorded voice */\n")
        f.write("window.KID_VOICE_IDS=" + json.dumps(index, separators=(",", ":")) + ";\n")
        # each game's own clips, so a game can fetch them ahead of time
        games = json.load(open(os.path.join(ROOT, "games.json"), encoding="utf-8"))
        per = {g: {l: [h for h in (fnv(l + "|" + norm(t)) for t in ts if norm(t)) if have(l, h)] for l, ts in ls.items()} for g, ls in games.items()}
        f.write("window.KID_VOICE_GAMES=" + json.dumps(per, separators=(",", ":")) + ";\n")


asyncio.run(main())
