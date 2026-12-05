"""हिसाब मिलेन rough cut: Flow drafts -> 1080p graded shots (app screens keyed into the green phones),
narration, music bed, then edit/index.html (HyperFrames).

  python -I build/cut.py          # media + html
  python -I build/cut.py html     # html only (after editing EDL / text)
  python -I build/cut.py B5 B6a   # re-cut those shots (+ their inserts), then html
  python -I build/cut.py voice [n05 ..]  # narration via ElevenLabs (missing lines, or the named ones re-voiced)

Story, order and lines are locked in ../PROMPTS.md. Times below are seconds in each 8 s Flow take.
"""
import json, re, shutil, subprocess, sys
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent          # flow-film/
VID = ROOT.parent                                       # marketing/video/
DRAFTS, ED = ROOT / "drafts", ROOT / "edit"
APP = VID / "demo-film/assets/video"
A = ED / "assets"
W, H, FPS = 1920, 1080, 24

# ── edit decision list ────────────────────────────────────────────────────────────────────────────────
# (shot, in, out, extras)  vol: clip gain (Flow levels vary, -16 to -44 LUFS) · subs: [(from, to, line)] clip-local ·
# n: [(from, narration id)] · big: centred supers · key: phone fill (hp = plain HostelPalika tick screen)
# Owner v2 (2026-12-01): no app screens in this film; the narrator + tick tags say what HostelPalika fixes.
EDL = [
    ("H1", 0.4, 1.6, {"vol": 1.6}), ("H2", 2.0, 2.9, {"vol": 4}), ("H3", 2.4, 3.3, {"vol": 4}), ("H4", 1.3, 2.1, {"vol": 4}),
    ("H5", 3.8, 7.0, {"n": [(0.2, "n01")]}),
    ("P1", 0.2, 5.3, {"n": [(0.3, "n02")]}),
    ("P2", 1.0, 7.6, {"n": [(0.2, "n03")]}),
    ("A1a", 1.0, 7.3, {"date": "Mangsir 1", "n": [(0.1, "n04")]}),
    ("A1b", 1.5, 6.9, {"subs": [(0.3, 2.9, "Didi, my brother will send it today."), (3.6, 5.3, "Okay, dear. Okay.")]}),
    ("A2a", 2.0, 7.9, {"n": [(2.3, "n05")]}),          # tea stall (v2 regen; old hilltop take = drafts/A2a_hill.mp4)
    ("A2b", 2.6, 7.6, {"pre": "delogo=x=2:y=2:w=80:h=66", "subs": [(0.8, 2.3, "Didi, I've sent it.")], "n": [(2.5, "n06")]}),  # Flow drew a fake channel logo top-left
    ("A2c", 0.0, 6.6, {"subs": [(3.6, 6.4, "Hmm, bhai… let me check and tell you.")]}),
    ("A3a", 1.2, 7.1, {"key": "shot", "subs": [(0.4, 2.5, "Dai, I paid mine yesterday!")], "n": [(2.6, "n07")]}),
    ("A3b", 0.6, 7.4, {"key": "chat", "n": [(0.1, "n08")]}),
    ("A3c", 1.6, 6.3, {"n": [(0.15, "n09")]}),
    ("A4a", 0.5, 6.1, {"key": "call", "n": [(0.2, "n10")]}),
    ("A4b", 2.6, 7.6, {"subs": [(1.0, 1.9, "The accounts don't match."), (2.9, 4.6, "Let's check again tomorrow, dai.")]}),
    ("A4c", 1.0, 5.6, {"vol": 2, "n": [(0.3, "n11")]}),
    ("A5", 1.6, 7.4, {"n": [(0.2, "n12")]}),
    ("T1", 0.6, 7.6, {"n": [(0.6, "n13"), (3.5, "n14")],
                      "big": [(0.6, 2.0, "You're not wrong."), (2.0, 3.4, "The notebook got too small."), (3.6, 6.9, "Poush 1")]}),
    ("B1", 0.4, 4.0, {"key": "hp", "n": [(0.3, "n15")]}),
    ("B2a", 0.6, 7.1, {"n": [(0.3, "n16")]}),
    ("B2b", 1.2, 6.6, {"key": "hp", "subs": [(0.3, 3.2, "Didi, my brother sent it!"), (3.9, 4.9, "It's arrived, dear.")]}),
    ("B3c", 1.6, 7.8, {"n": [(0.5, "n17")]}),
    ("B4a", 0.5, 7.4, {"n": [(0.2, "n19")]}),
    ("B4b", 3.4, 6.6, {"key": "hp", "subs": [(1.6, 2.4, "It's in!")]}),
    ("E1", 1.0, 6.2, {"n": [(0.25, "n20")]}),
    ("B5", 3.0, 7.1, {"key": "hp", "n": [(0.2, "n21")]}),
    ("E2", 1.0, 4.9, {"n": [(0.2, "n22")]}),
    ("E3", 1.6, 7.0, {"n": [(0.15, "n23")]}),
    ("B6a", 0.2, 7.8, {"key": "hp", "n": [(0.2, "n24"), (4.15, "n25")]}),
    ("B6b", 1.0, 7.8, {"subs": [(0.4, 1.5, "The accounts match."), (2.7, 6.7, "They always matched, dai… now you can just see it.")]}),
    ("B7", 0.5, 3.8, {"n": [(0.5, "n26")]}),
    ("E4", 0.5, 4.6, {"n": [(0.4, "n27")]}),
]
END = 11.9         # end card
END_N = [(0.6, "n28"), (6.0, "n29")]   # narrator lines on the end card
DLG_VOL = 1.6          # character lines sit ~4 dB under the narrator otherwise


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, **kw)


# ── narration (v2): build/narration.json -> ElevenLabs -> edit/assets/vo/<id>.mp3 (trimmed, 1.15x, -13 LUFS) ──
VOICE = "Y8dWM5eTBdQsK8NNi92Y"          # Kamal Subedi (owner pick, 2026-12-01)
NARR = {l["id"]: l for l in json.loads((ROOT / "build/narration.json").read_text(encoding="utf-8"))}
VO = A / "vo"


def voice(ids=()):
    import urllib.request
    env = dict(l.split("=", 1) for l in (VID / ".env").read_text().splitlines() if "=" in l and not l.lstrip().startswith("#"))
    VO.mkdir(parents=True, exist_ok=True)
    for i, l in NARR.items():
        raw = VO / f"{i}_raw.mp3"
        if (i not in ids) if ids else raw.exists(): continue
        req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_128",
                                     data=json.dumps({"text": l["text"], "model_id": "eleven_v3", "language_code": "ne"}).encode(),
                                     headers={"xi-api-key": env["ELEVENLABS_API_KEY"].strip(), "Content-Type": "application/json"})
        raw.write_bytes(urllib.request.urlopen(req).read()); print(i, "voiced", flush=True)
    trim = "silenceremove=start_periods=1:start_threshold=-45dB"
    for i in NARR:
        if (VO / f"{i}_raw.mp3").exists():
            run(["ffmpeg", "-v", "error", "-y", "-i", str(VO / f"{i}_raw.mp3"), "-af", f"{trim},areverse,{trim},areverse,atempo=1.15,loudnorm=I=-13:TP=-1.0",
                 "-ar", "48000", "-b:a", "192k", str(VO / f"{i}.mp3")])
            print(i, f"{dur_of(VO / f'{i}.mp3'):.2f}s", NARR[i]["text"])


def dur_of(p):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                                capture_output=True, text=True, check=True).stdout)


def chunks(text, cap=58):
    """Subtitle pieces: one per sentence; a long sentence splits after its dash/commas, pieces re-joined up to `cap` chars."""
    out = []
    for p in re.split(r"(?<=[।?.!])\s+", text):
        cur = ""
        for q in re.split(r"(?<=[—,])\s+", p):
            if cur and len(cur) + 1 + len(q) > cap: out.append(cur); cur = q
            else: cur = f"{cur} {q}".strip()
        out.append(cur)
    return [c for c in out if c]


# ── phone fills ───────────────────────────────────────────────────────────────────────────────────────
SW, SH = 720, 1580


def rr(d, box, r, fill):
    d.rounded_rectangle(box, r, fill=fill)


def receipt_card(d, x, y, w, seed):
    """A generic payment-success screenshot (no brand): white card, green tick, grey lines."""
    rng = np.random.default_rng(seed)
    rr(d, (x, y, x + w, y + w * 1.25), 18, (250, 250, 250))
    cx, cy, r = x + w / 2, y + w * .28, w * .13
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(46, 170, 90))
    d.line((cx - r * .45, cy, cx - r * .1, cy + r * .4, cx + r * .5, cy - r * .35), fill="white", width=max(3, int(w / 40)))
    rr(d, (x + w * .25, y + w * .5, x + w * .75, y + w * .58), 6, (40, 40, 40))
    for i in range(4):
        L = w * (.35 + .4 * rng.random())
        rr(d, (x + w * .12, y + w * (.7 + i * .12), x + w * .12 + L, y + w * (.75 + i * .12)), 5, (205, 205, 205))


def fill_shot():
    im = Image.new("RGB", (SW, SH), (238, 238, 238)); d = ImageDraw.Draw(im)
    rr(d, (0, 0, SW, 130), 0, (60, 64, 62))
    receipt_card(d, 60, 260, 600, 3)
    return np.asarray(im, dtype=np.float32)


def fill_chat():
    im = Image.new("RGB", (SW, 9000), (232, 228, 222)); d = ImageDraw.Draw(im)
    y, i = 40, 0
    while y < 8800:
        left = i % 3 != 2; w = 420; x = 40 if left else SW - 40 - w
        rr(d, (x - 14, y - 14, x + w + 14, y + w * 1.25 + 60), 22, (255, 255, 255) if left else (214, 240, 214))
        receipt_card(d, x, y, w, i)
        rr(d, (x + w - 90, y + w * 1.25 + 22, x + w, y + w * 1.25 + 38), 6, (170, 170, 170))
        y += int(w * 1.25 + 110); i += 1
    return np.asarray(im, dtype=np.float32)


def fill_call():
    g = np.linspace(0, 1, SH)[:, None, None]
    im = (np.array([30, 44, 38]) * (1 - g) + np.array([12, 17, 15]) * g) * np.ones((SH, SW, 3))
    pil = Image.fromarray(im.astype(np.uint8)); d = ImageDraw.Draw(pil)
    d.ellipse((260, 330, 460, 530), fill=(120, 130, 125))
    rr(d, (220, 590, 500, 630), 12, (200, 205, 202)); rr(d, (290, 660, 430, 690), 10, (110, 120, 115))
    for i, c in enumerate([(90, 98, 94), (90, 98, 94), (90, 98, 94)]):
        cx = 180 + i * 180; d.ellipse((cx - 60, 1100, cx + 60, 1220), fill=c)
    d.ellipse((300, 1330, 420, 1450), fill=(220, 60, 60))
    return np.asarray(pil, dtype=np.float32)


def fill_hp():
    """Plain HostelPalika screen for the Poush phones: white, the mark, a green tick (no real app UI, owner v2)."""
    im = Image.new("RGB", (SW, SH), (250, 251, 250)); d = ImageDraw.Draw(im)
    mk = Image.open(VID / "launch-film/assets/img/mark.png").convert("RGBA").resize((150, 150))
    im.paste(mk, (SW // 2 - 75, 250), mk)
    cx, cy, r = SW / 2, 820, 170
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(18, 169, 93))
    d.line((cx - 75, cy + 5, cx - 18, cy + 62, cx + 85, cy - 55), fill="white", width=30, joint="curve")
    for k, L in enumerate((380, 260)):
        rr(d, (SW / 2 - L / 2, 1080 + k * 60, SW / 2 + L / 2, 1104 + k * 60), 12, (214, 220, 216))
    return np.asarray(im, dtype=np.float32)


# ── keying ────────────────────────────────────────────────────────────────────────────────────────────
def homography(src, dst):
    a, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        a += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]; b += [u, v]
    h = np.linalg.solve(np.array(a, float), np.array(b, float))
    return np.append(h, 1).reshape(3, 3)


def corners(mask):
    ys, xs = np.nonzero(mask)
    s, d = xs + ys, xs - ys
    q = np.array([[xs[s.argmin()], ys[s.argmin()]], [xs[d.argmax()], ys[d.argmax()]],
                  [xs[s.argmax()], ys[s.argmax()]], [xs[d.argmin()], ys[d.argmin()]]], float)   # TL TR BR BL
    c = q.mean(0)
    return c + (q - c) * 1.05          # rounded screen corners sit inside the diagonal extremes


def key_frame(fr, fills, tracks):
    """Replace every green phone screen in fr (H x W x 3 float) with its fill; returns frame, phone centres."""
    r, g, b = fr[..., 0], fr[..., 1], fr[..., 2]
    spill = g - np.maximum(r, b)
    hard = (g > 70) & (spill > 40)
    lab, n = ndi.label(ndi.binary_opening(hard, iterations=2))
    if n == 0:
        return fr, []
    areas = ndi.sum(hard, lab, range(1, n + 1))
    keep = [i + 1 for i, a in enumerate(areas) if a > 1500]
    out, centres, new_tracks = fr.copy(), [], []
    for k, comp in enumerate(sorted(keep, key=lambda i: -areas[i - 1])):
        m = lab == comp
        q = corners(m); c = q.mean(0)
        prev = min(tracks, key=lambda t: np.linalg.norm(t.mean(0) - c), default=None)
        if prev is not None and np.linalg.norm(prev.mean(0) - c) < 140:
            q = prev * .35 + q * .65
        new_tracks.append(q); centres.append(q.mean(0))
        src = fills[min(k, len(fills) - 1)]
        sh, sw = src.shape[:2]
        Hm = homography(q, [(0, 0), (sw, 0), (sw, sh), (0, sh)])
        x0, y0 = np.floor(q.min(0)).astype(int) - 2; x1, y1 = np.ceil(q.max(0)).astype(int) + 3
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, W), min(y1, H)
        yy, xx = np.mgrid[y0:y1, x0:x1]
        p = Hm @ np.stack([xx.ravel(), yy.ravel(), np.ones(xx.size)])
        u, v = p[0] / p[2], p[1] / p[2]
        warped = np.stack([ndi.map_coordinates(src[..., ch], [v, u], order=1, cval=18).reshape(xx.shape) for ch in range(3)], -1)
        region = ndi.binary_dilation(m, iterations=5)[y0:y1, x0:x1]
        alpha = np.clip((spill[y0:y1, x0:x1] - 18) / 45, 0, 1) * region
        alpha = ndi.gaussian_filter(alpha, .8)[..., None]
        out[y0:y1, x0:x1] = out[y0:y1, x0:x1] * (1 - alpha) + warped * .9 * alpha
    ring = ndi.binary_dilation(hard, iterations=8)
    og = out[..., 1]; lim = np.maximum(out[..., 0], out[..., 2])
    out[..., 1] = np.where(ring & (og > lim), lim + (og - lim) * .15, og)
    tracks[:] = new_tracks
    return out, centres


PRE = f"scale={W}:{H}:flags=lanczos,unsharp=5:5:0.55,eq=contrast=1.03:saturation=1.03"
POST = "noise=alls=5:allf=t,vignette=angle=PI/5"


def cut_shot(sid, a, b, ex):
    dur = b - a; out = A / "clips" / f"{sid}.mp4"
    af = f"afade=t=in:d=0.04,afade=t=out:st={dur - 0.07:.3f}:d=0.07"
    src = ["-ss", f"{a:.3f}", "-t", f"{dur:.3f}", "-i", str(DRAFTS / f"{sid}.mp4")]
    pre = f"{ex['pre']},{PRE}" if ex.get("pre") else PRE
    enc = ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-r", str(FPS),
           "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", af, "-movflags", "+faststart"]
    key = ex.get("key")
    if not key:
        run(["ffmpeg", "-v", "error", "-y", *src, "-vf", f"{pre},{POST}", *enc, str(out)]); return None
    n = round(dur * FPS)
    F = {"shot": fill_shot, "chat": fill_chat, "call": fill_call, "hp": fill_hp}[key]()
    if True:
        fills_at = (lambda i: [F[int(i * 1500 / FPS) % (F.shape[0] - SH):][:SH]]) if key == "chat" else (lambda i: [F])
    dec = subprocess.Popen(["ffmpeg", "-v", "error", *src, "-vf", pre, "-frames:v", str(n), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                           stdout=subprocess.PIPE)
    encp = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                             *src, "-map", "0:v", "-map", "1:a", "-vf", POST, *enc, "-shortest", str(out)], stdin=subprocess.PIPE)
    tracks, last = [], None
    for i in range(n):
        buf = dec.stdout.read(W * H * 3)
        if len(buf) < W * H * 3:
            break
        fr, cs = key_frame(np.frombuffer(buf, np.uint8).reshape(H, W, 3).astype(np.float32), fills_at(i), tracks)
        if cs: last = cs[0]
        encp.stdin.write(np.clip(fr, 0, 255).astype(np.uint8).tobytes())
    encp.stdin.close(); encp.wait(); dec.wait()
    return None if last is None else [round(float(last[0])), round(float(last[1]))]


def media(only=()):
    for sub in ("clips", "audio", "fonts", "img", "js", "sfx"):
        (A / sub).mkdir(parents=True, exist_ok=True)
    for src, dst in [(VID / "demo-film/assets/fonts", A / "fonts"), (VID / "lib/bg", A / "js"), (ROOT / "assets/audio", A / "audio")]:
        for f in src.iterdir():
            if f.suffix in (".ttf", ".js", ".mp3"): shutil.copy(f, dst / f.name)
    mark = Image.open(VID / "launch-film/assets/img/mark.png").convert("RGBA")          # HP mark, made white for dark frames
    white = Image.new("RGBA", mark.size, (255, 255, 255, 255)); white.putalpha(mark.split()[3]); white.save(A / "img/mark-white.png")
    bd = Image.open(ROOT / "assets/google-play-badge-src.png").convert("RGBA")          # Google's official badge
    bd.crop(bd.split()[3].getbbox()).save(A / "img/google-play-badge.png")
    for sfx, name in [("notify/mid_tine", "tine"), ("pro_impact/swell", "slam"), ("logo_sting/soft_bloom", "sting")]:
        run(["earshot", "sfx", "render", sfx, "-o", str(A / "sfx" / f"{name}.wav")], capture_output=True)
    cj = ROOT / "build" / "centres.json"
    centres = json.loads(cj.read_text()) if only and cj.exists() else {}
    for sid, a, b, ex in EDL:
        if only and sid not in only: continue
        c = cut_shot(sid, a, b, ex)
        if c: centres[sid] = c
        print(sid, c or "", flush=True)
    (ROOT / "build" / "centres.json").write_text(json.dumps(centres))
    print("media done")


# ── composition ───────────────────────────────────────────────────────────────────────────────────────
CSS = """
@font-face { font-family: "Mukta"; src: url("assets/fonts/Mukta-SemiBold.ttf") format("truetype"); font-weight: 600; }
@font-face { font-family: "Mukta"; src: url("assets/fonts/Mukta-Bold.ttf") format("truetype"); font-weight: 700; }
@font-face { font-family: "Mukta"; src: url("assets/fonts/Mukta-Medium.ttf") format("truetype"); font-weight: 500; }
@font-face { font-family: "Inter Tight"; src: url("assets/fonts/InterTight[wght].ttf") format("truetype"); font-weight: 100 900; }
* { box-sizing: border-box; }
body { margin: 0; background: #050706; }
#root { position: relative; width: 100%; height: 100%; overflow: hidden; background: #050706; color: #fff; font-family: "Mukta", sans-serif; }
.shot { position: absolute; inset: 0; }
.shot video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.tag { position: absolute; left: 96px; top: 86px; display: flex; flex-direction: column; gap: 14px; padding: 22px 34px 26px;
  border-radius: 28px; background: rgba(6, 22, 13, .46); box-shadow: 0 0 0 1.5px rgba(255,255,255,.14); }
.tag .hp { display: flex; align-items: center; gap: 12px; font: 700 30px/1 "Inter Tight"; letter-spacing: -.01em; opacity: .92; }
.tag .hp img { width: 40px; height: 40px; }
.tag b { display: flex; align-items: center; gap: 18px; font: 700 54px/1.15 "Inter Tight"; letter-spacing: -.01em; white-space: nowrap; }
.tag .ck { position: relative; flex: none; width: 52px; height: 52px; border-radius: 50%; background: #12a95d; }
.tag .ck::after { content: ""; position: absolute; left: 18px; top: 9px; width: 13px; height: 25px; border: solid #fff; border-width: 0 6px 6px 0; transform: rotate(45deg); }
.sub { position: absolute; left: 0; right: 0; bottom: 62px; display: flex; justify-content: center; z-index: 5; }
.sub span { font: 600 44px/1.3 "Inter Tight"; padding: 6px 22px; text-shadow: 0 2px 10px rgba(0,0,0,.85), 0 0 3px rgba(0,0,0,.9); white-space: nowrap; }
.date { position: absolute; left: 120px; bottom: 200px; font: 700 64px/1 "Inter Tight"; letter-spacing: .02em; text-shadow: 0 4px 24px rgba(0,0,0,.6); }
.date i { display: block; width: 72px; height: 4px; background: #25c26a; margin-bottom: 22px; border-radius: 2px; }
.hinge { position: absolute; left: 0; right: 0; top: 0; height: 1080px; display: flex; align-items: center; justify-content: center; }
.hinge b { font: 700 88px/1.2 "Inter Tight"; letter-spacing: -.02em; text-shadow: 0 6px 40px rgba(0,0,0,.6); white-space: nowrap; }
#end { position: absolute; inset: 0; }
.cv { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; opacity: 0; }
#vig { position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse at center, rgba(0,0,0,0) 55%, rgba(0,0,0,.45) 100%); }
.endc { position: absolute; left: 0; right: 0; display: flex; justify-content: center; align-items: center; gap: 22px; white-space: nowrap; }
#tag { top: 300px; font: 600 58px/1.2 "Inter Tight"; letter-spacing: -.01em; }
#brand { top: 420px; font: 700 76px/1 "Inter Tight"; letter-spacing: -.02em; }
#brand img { width: 96px; height: 96px; }
#cta { top: 590px; font: 700 60px/1.2 "Inter Tight"; letter-spacing: -.01em; }
#cta span { background: #fff; color: #08391d; padding: 10px 40px 14px; border-radius: 999px; }
#where { top: 740px; font: 600 44px/1 "Inter Tight"; gap: 34px; }
#where img { height: 92px; width: auto; }
#where b { font-weight: 700; }
#small { top: 872px; font: 500 32px/1.2 "Inter Tight"; opacity: .8; }
"""


def html():
    centres = json.loads((ROOT / "build" / "centres.json").read_text())
    el, js, music_pts, narr, shots = [], [], [], [], []
    t, tr = 0.0, 0
    part2 = None
    ins_n = 0
    for sid, a, b, ex in EDL:
        dur = round(b - a, 3)
        if sid == "T1": part2 = t
        if sid == "B4a": guitar_at = t
        el.append(f'@@{sid}@@')          # video written after the loop, once its narration duck lane is known
        shots.append((sid, t, dur, ex.get("vol", DLG_VOL if ex.get("subs") else 1), tr % 2))
        tr += 1
        for s0, s1, line in ex.get("subs", []):
            el.append(f'<div class="sub clip" data-start="{t + s0:.3f}" data-duration="{s1 - s0:.3f}" data-track-index="6"><span>{line}</span></div>')
            music_pts.append((t + s0, t + s1))
        for off, nid in ex.get("n", []):          # narrator line from clip-local `off`; may run on over the next shot
            n0 = t + off; nd = dur_of(VO / f"{nid}.mp3")
            el.append(f'<audio id="vo_{nid}" src="assets/vo/{nid}.mp3" data-start="{n0:.3f}" data-duration="{nd:.3f}" data-track-index="{14 + len(narr) % 2}" data-volume="1"></audio>')
            narr.append((n0, n0 + nd, nid))
            if NARR[nid].get("tag"):          # tick tag: what HostelPalika fixes, held over its line
                gid = f"g_{nid}"
                el.append(f'<div class="tag clip" id="{gid}" data-start="{n0 + .15:.3f}" data-duration="{nd + .35:.3f}" data-track-index="5">'
                          f'<span class="hp"><img src="assets/img/mark-white.png" alt="">HostelPalika</span><b><i class="ck"></i>{NARR[nid]["tag"]}</b></div>')
                js.append(f'tl.fromTo("#{gid}", {{opacity: 0, x: -30}}, {{opacity: 1, x: 0, duration: .45, ease: "power3.out"}}, {n0 + .15:.3f})'
                          f'.to("#{gid}", {{opacity: 0, duration: .3}}, {n0 + nd + .2:.3f});')
            if not NARR[nid].get("nosub"):
                cs = chunks(NARR[nid]["en"]); tot = sum(map(len, cs)); c0 = n0
                for c in cs:
                    cd = nd * len(c) / tot
                    el.append(f'<div class="sub clip" data-start="{c0:.3f}" data-duration="{cd:.3f}" data-track-index="6"><span>{c}</span></div>')
                    c0 += cd
        for k, (s0, s1, line) in enumerate(ex.get("big", [])):          # big centred supers (hinge)
            bid = f"h_{sid}_{k}"
            el.append(f'<div class="hinge clip" id="{bid}" data-start="{t + s0:.3f}" data-duration="{s1 - s0:.3f}" data-track-index="7"><b>{line}</b></div>')
            js.append(f'tl.fromTo("#{bid} b", {{opacity: 0, y: 14}}, {{opacity: 1, y: 0, duration: .45, ease: "power2.out"}}, {t + s0:.3f})'
                      f'.to("#{bid} b", {{opacity: 0, duration: .3}}, {t + s1 - .3:.3f});')
        if "date" in ex:
            el.append(f'<div class="date clip" id="d_{sid}" data-start="{t + .5:.3f}" data-duration="{dur - .7:.3f}" data-track-index="7"><i></i>{ex["date"]}</div>')
            js.append(f'tl.fromTo("#d_{sid}", {{opacity: 0, y: 16}}, {{opacity: 1, y: 0, duration: .5, ease: "power2.out"}}, {t + .5:.3f});')
        if sid == "T1":
            el.append(f'<audio id="fx_slam" src="assets/sfx/slam.wav" data-start="{t:.3f}" data-duration="1.1" data-track-index="11" data-volume="0.5"></audio>')
        t += dur
    t_end = round(t, 3); total = round(t_end + END, 3)
    for off, nid in END_N:
        n0 = t_end + off; nd = dur_of(VO / f"{nid}.mp3")
        el.append(f'<audio id="vo_{nid}" src="assets/vo/{nid}.mp3" data-start="{n0:.3f}" data-duration="{nd:.3f}" data-track-index="{14 + len(narr) % 2}" data-volume="1"></audio>')
        narr.append((n0, n0 + nd, nid))
        cs = chunks(NARR[nid]["en"]); tot = sum(map(len, cs)); c0 = n0
        for c in cs:
            cd = nd * len(c) / tot
            el.append(f'<div class="sub clip" data-start="{c0:.3f}" data-duration="{cd:.3f}" data-track-index="6"><span>{c}</span></div>'); c0 += cd
    js.append(f'tl.fromTo("#where", {{scale: 1}}, {{scale: 1.12, duration: .35, yoyo: true, repeat: 1, ease: "power2.inOut"}}, {t_end + END_N[1][0] + .4:.3f});')
    # Flow sound dips under the narrator; warn where two voices overlap
    speech = sorted([(s0, s1, "line") for s0, s1 in music_pts] + narr)
    for (a0, a1, an), (b0, b1, bn) in zip(speech, speech[1:]):
        if b0 < a1 - .05: print(f"WARN overlap {an} {a0:.1f}-{a1:.1f} / {bn} {b0:.1f}-{b1:.1f}")
    for sid, s, d, vol, trk in shots:
        pts = [(0, 1)]
        for n0, n1, _ in narr:
            if n1 > s and n0 < s + d:
                pts += [(n0 - s - .2, 1), (n0 - s, .25), (n1 - s, .25), (n1 - s + .3, 1)]
        lane = json.dumps({"version": 1, "lanes": [{"target": "volume", "points": [{"t": round(x, 3), "v": v} for x, v in sorted(pts)]}]})
        el[el.index(f"@@{sid}@@")] = (f'<div class="shot" id="w_{sid}"><video id="v_{sid}" class="clip" src="assets/clips/{sid}.mp4" playsinline data-has-audio="true" '
                                      f"data-start=\"{s:.3f}\" data-duration=\"{d:.3f}\" data-track-index=\"{trk}\" data-volume=\"{vol}\" data-automation='{lane}'></video></div>")
    music_pts += [(n0, n1) for n0, n1, _ in narr]; music_pts.sort()
    # end card on the house background (lib/bg): grainient, green ramp settling to grey
    el.append(f'<div id="end" class="clip" data-start="{t_end:.3f}" data-duration="{END}" data-track-index="8">'
              '<canvas id="cvGR" class="cv" width="1280" height="720"></canvas><div id="vig"></div>'
              '<div id="tag" class="endc">The new, trusted way to run a hostel</div>'
              '<div id="brand" class="endc"><img src="assets/img/mark-white.png" alt="">HostelPalika</div>'
              '<div id="cta" class="endc"><span>Start your free trial today</span></div>'
              '<div id="where" class="endc"><img src="assets/img/google-play-badge.png" alt="Get it on Google Play"><b>hostelpalika.com</b></div>'
              '<div id="small" class="endc">Add your existing residents in one go</div></div>')
    el.append(f'<audio id="fx_sting" src="assets/sfx/sting.wav" data-start="{t_end + .9:.3f}" data-duration="1.85" data-track-index="11" data-volume="0.4"></audio>')
    for k, (sel, at) in enumerate([("#tag", .3), ("#brand", 1.0), ("#cta", 1.8), ("#where", 2.4), ("#small", 2.9)]):
        js.append(f'tl.fromTo("{sel}", {{opacity: 0, y: 20}}, {{opacity: 1, y: 0, duration: .55, ease: "power3.out"}}, {t_end + at:.3f});')
    js.append(f'tl.fromTo("#cvGR", {{opacity: 0}}, {{opacity: 1, duration: .4}}, {t_end:.3f});')
    # music: sarangi from the hinge, acoustic guitar from B4a, ducked under every line from the hinge on
    p2 = part2
    bed_d = round(total - p2, 3)
    pts = [(0, 0), (1.2, .55)]
    merged = []
    for s0, s1 in music_pts:          # one duck across gaps under 0.8 s
        if merged and s0 < merged[-1][1] + .8: merged[-1][1] = max(merged[-1][1], s1)
        else: merged.append([s0, s1])
    for s0, s1 in merged:
        if s0 > p2:
            pts += [(s0 - p2 - .25, .55), (s0 - p2, .15), (s1 - p2, .15), (s1 - p2 + .35, .55)]
    pts += [(bed_d - END, .55), (bed_d - END + 1, .8), (bed_d - .8, .8), (bed_d, 0)]
    pts.sort()
    lane = json.dumps({"version": 1, "lanes": [{"target": "volume", "points": [{"t": round(x, 3), "v": v} for x, v in pts]}]})
    el.append(f"<audio id=\"bed\" src=\"assets/audio/bed.mp3\" data-start=\"{p2:.3f}\" data-duration=\"{bed_d:.3f}\" data-track-index=\"10\" data-volume=\"0.6\" data-automation='{lane}'></audio>")
    x = guitar_at - p2      # sarangi (quiet solo, lifted) crossfades into the acoustic guitar
    run(["ffmpeg", "-v", "error", "-y", "-i", str(A / "audio/sarangi_psubhashish.mp3"), "-i", str(A / "audio/guitar_lolamoore.mp3"), "-filter_complex",
         f"[0]atrim=0:{x + 1:.2f},volume=2.4[a];[1]atrim=0:{bed_d - x + 1.5:.2f},volume=0.85[b];[a][b]acrossfade=d=2[o]",
         "-map", "[o]", "-b:a", "192k", str(A / "audio/bed.mp3")])
    (ROOT / "build" / "timing.json").write_text(json.dumps({"part2": p2, "end": t_end, "total": total}))
    doc = f"""<!doctype html>
<html lang="ne"><head><meta charset="UTF-8"><meta name="viewport" content="width=1920, height=1080">
<title>हिसाब मिलेन — HostelPalika</title><script src="assets/js/gsap.min.js"></script><script src="assets/js/bg.js"></script>
<style>{CSS}</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-width="1920" data-height="1080" data-duration="{total}">
{chr(10).join(el)}
</div>
<script>
const tl = gsap.timeline({{ paused: true }});
{chr(10).join(js)}
const GREEN = BG.ramp(["#030604", "#062a15", "#0f6633", "#25a85c", "#c4efcf"]), GREY = BG.ramp(["#0c0e0d", "#141715", "#1d211f", "#2a2f2c", "#3a413d"]);
const gr = BG.grainient(document.querySelector("#cvGR"));
const T0 = {t_end};
tl.eventCallback("onUpdate", () => {{ const t = tl.time(); if (t < T0) return;
  gr.draw(t, {{ ramp: GREEN, count: 5, type: 1, angle: 0, flow: 1.1, scale: 1, silk: .45, bands: 1, variation: 2, lift: -.35, gain: 1, grain: .07, speed: 1.6 }}); }});
window.__timelines["main"] = tl;
</script></body></html>
"""
    (ED / "index.html").write_text(doc, encoding="utf-8")
    print(f"index.html: {total:.1f} s (part 2 at {p2:.1f}, end card at {t_end:.1f})")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1:2] == ["voice"]:
        voice(sys.argv[2:]); sys.exit()
    if sys.argv[1:] != ["html"]:
        media(sys.argv[1:])
    html()
