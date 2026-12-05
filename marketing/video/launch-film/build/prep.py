# python build/prep.py — audio for the launch film from assets/audio/*_raw.mp3 + build/stt.json
# main lines: cut to speech, 1.08x, loudnorm; names: 1.12x; tagline: six voices aligned word by word
# (scribe word starts) and mixed into one unison take; music: one-min film track, drop → its ending.
import json, subprocess, os
D = os.path.join(os.path.dirname(__file__), "..", "assets", "audio")
stt = json.load(open(os.path.join(os.path.dirname(__file__), "stt.json"), encoding="utf8"))
ff = lambda *a: subprocess.run(["ffmpeg", "-v", "error", "-y", *a], check=True)
dur = lambda f: float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], capture_output=True, text=True).stdout)
P = lambda n: os.path.join(D, n)
LN = "loudnorm=I=-16:TP=-1.5:LRA=7"

def line(id, tempo):
    s = stt[f"{id}_raw.mp3"]; a, b = max(0, s["start"] - 0.04), s["end"] + 0.10
    ff("-i", P(f"{id}_raw.mp3"), "-af", f"atrim={a}:{b},asetpts=N/SR/TB,atempo={tempo},afade=t=in:d=0.02,areverse,afade=t=in:d=0.06,areverse,{LN}",
       "-ar", "44100", "-c:a", "libmp3lame", "-q:a", "2", P(f"{id}.mp3"))
    return round(dur(P(f"{id}.mp3")), 3)

out = {}
for id in ["v1", "v2", "v3", "v4", "s1", "f1", "f2", "f3", "f4", "f5", "f6", "v5", "w1", "b1", "m1"]:
    if os.path.exists(P(f"{id}_raw.mp3")): out[id] = line(id, 1.08)
for id in ["n_aswin"]: out[id] = line(id, 1.12)   # Aswin says the name; the six voices only do the tagline

# tagline unison: segment starts at words 0,1,2,4,5 (नयाँ र kept together), last segment to speech end
V = ["t_aswin", "t_kamal", "t_sarita", "t_abi", "t_pramisha", "t_ashok"]
cuts = {}
for v in V:
    w = stt[f"{v}_raw.mp3"]["words"]
    cuts[v] = [w[0][1], w[1][1], w[2][1], w[4][1], w[5][1], w[-1][2] + 0.08]
segs = [sum(cuts[v][i + 1] - cuts[v][i] for v in V) / len(V) for i in range(5)]
pan = {"t_aswin": 0.0, "t_kamal": -0.35, "t_sarita": 0.3, "t_abi": -0.2, "t_pramisha": 0.4, "t_ashok": 0.15}
for v in V:
    c = cuts[v]
    parts = "".join(f"[0:a]atrim={c[i]}:{c[i + 1]},asetpts=N/SR/TB,atempo={(c[i + 1] - c[i]) / segs[i]:.4f}[s{i}];" for i in range(5))
    l, r = 1 - max(0, pan[v]), 1 + min(0, pan[v])
    ff("-i", P(f"{v}_raw.mp3"), "-filter_complex",
       parts + "".join(f"[s{i}]" for i in range(5)) + f"concat=n=5:v=0:a=1,{LN},aformat=channel_layouts=stereo,pan=stereo|c0={l:.2f}*c0|c1={r:.2f}*c1[o]",
       "-map", "[o]", "-ar", "44100", P(f"{v}_al.wav"))
ff(*sum([["-i", P(f"{v}_al.wav")] for v in V], []), "-filter_complex",
   "".join(f"[{i}:a]" for i in range(len(V))) + f"amix=inputs={len(V)}:normalize=0,afade=t=in:d=0.02,areverse,afade=t=in:d=0.1,areverse,{LN}[o]",
   "-map", "[o]", "-c:a", "libmp3lame", "-q:a", "2", P("tag.mp3"))
out["tag"] = round(dur(P("tag.mp3")), 3)
out["tag_words"] = [round(sum(segs[:i]), 3) for i in range(5)]  # word starts inside tag.mp3

# music: drop at 80 s (opening), skip the 96–104 s breakdown so the 104 s drop lands on Residents (14.0 s),
# repeat 12 s of that drop for the three spliced-in sections (they add 12.0 s), then the track's own ending
# lands on the flash (54.6 s); every join keeps the 2 s bar phase
M = os.path.join(D, "..", "..", "..", "one-min-film", "assets", "audio", "music_v4_raw.mp3")
ff("-i", M, "-filter_complex",
   "[0:a]atrim=80.0:94.04,asetpts=N/SR/TB[a];[0:a]atrim=104.0:132.64,asetpts=N/SR/TB[b];[0:a]atrim=120.64:132.64,asetpts=N/SR/TB[d];"
   "[0:a]atrim=136.6:145.0,asetpts=N/SR/TB[c];"
   "[a][b]acrossfade=d=0.04[ab];[ab][d]acrossfade=d=0.04[abd];[abd][c]acrossfade=d=0.04[m];[m]afade=t=out:st=59.7:d=0.9[o]",
   "-map", "[o]", "-c:a", "libmp3lame", "-q:a", "2", P("music.mp3"))
out["music"] = round(dur(P("music.mp3")), 3)
json.dump(out, open(os.path.join(os.path.dirname(__file__), "audio.json"), "w"), indent=1)
print(out)
