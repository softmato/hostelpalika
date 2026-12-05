# हिसाब मिलेन — handoff (state on 2026-12-01)

**The story is locked in `PROMPTS.md` — that file is the source of truth. Do not rewrite the story.**
Read PROMPTS.md first, then this file.

## Owner rules (all binding)
- Goal: a hostel owner / admin / warden watches and thinks "I have to try this". In favour of owner, admin
  and warden; neutral to everyone; **no villain** — residents and families always pay, the notebook and
  screenshots are the problem.
- Real, natural, cinematic, clean, trustworthy. Part 1 shows problems lightly — **never dark or horror**
  (first A1a with a whisper felt like horror and was redone). The app is the bright, calm answer.
- No black screens (hook = sound-synced macro cascade, hinge line over a night→dawn time-lapse).
- Faces: younger (no middle-aged leads) and a real Nepali mix, not all hill faces.
- App appears only as real recorded admin screens keyed into green phones (`demo-film/assets/video/`,
  mapping in PROMPTS.md). Never public/resident screens, never `applock`.
- Landscape 16:9 master; delivery 1080p.
- Credits: 360p drafts for everything (done); after the rough cut, upgrade only the ~12–15 hero face shots
  to 720p (24 credits each) and download them "1080p Upscaled". Don't waste credits.
- Flow's policy filter refuses spoken lines with a named person + "fee"; keep money words out of dialogue.

## Flow
- Chrome (Claude in Chrome tab group), account u/1, project "Hisab Milena - HostelPalika film":
  https://flow.google.com/u/1/project/7d3e0cca-a7a4-4bcd-b33f-4d2548038e14
- Model Omni 1.2 Flash, Video · 360p · 8s · x1 = 8 credits. ~738 credits left (reset Dec 17).
- Characters (Flow → Characters): Hari dai (36, Chhetri, owner), Kamala didi (34, girls hostel warden),
  Suraj (28, boys hostel warden), Anisha (19, Brahmin), Rohan (20), Bikash (25, Brahmin, Ilam).
- Attaching a character: click the main prompt box, type `@`, wait, type the name (goes into the picker's
  search), click the "<Name> Character" option → it becomes an inline chip. Verify the picker opened
  before typing the name, or the name lands in Flow's top search bar.

## All 37 shots exist as 360p drafts. Flow title → shot ID
| Shot | Flow title | Shot | Flow title |
|---|---|---|---|
| H1 | Smartphone vibrating on wooden desk | B1 | (rooftop tea, Kamala) — title not yet seen |
| H2 | Finger pressing calculator key | B2a | Hostel warden walking with tea |
| H3 | Woman knocking on wooden door | B2b | People talking in corridor |
| H4 | Pen writing in ledger | B3a | Man talking on phone |
| H5 | Warden reading messages in corridor | B3b | Hostel warden talking on phone |
| P1 | Drone flying over Kathmandu valley | B3c | Man looking over tea gardens |
| P2 | Man rides scooter in traffic | B4a | Student scans QR code on door… |
| A1a | Warden knocking on hostel door (NEW, bright) | B4b | Warden drinking tea and smiling |
| A1b | Student opening door to warden | B5 | Hostel owners exchanging cash pa… |
| A2a | Man standing on tea plantation | B6a | Man holding smartphone at desk |
| A2b | Man making phone call outdoors | B6b | Man and woman settling accounts |
| A2c | Warden searching phone in corridor | B7 | Hostel warden walks Kathmandu lane |
| A3a | Students showing green phone scr… | E1 | Woman watering plants at hostel |
| A3b | Hostel warden scrolling phone at… | E2 | Hostel owner drinking tea |
| A3c | Hostel warden and students laughing | E3 | Warden and student exchanging money |
| A4a | Hands reviewing ledger at desk | E4 | Windows lighting up over Kathmandu |
| A4b | Two people reviewing financial a… | T1 | Sunrise over Kathmandu rooftops |
| A4c | Ledger on desk at night | A5 | Hostel warden walks home alone |
Discard: "Hostel warden knocks on door" (old horror A1a), both "Student shows phone to warden" (old A2 test).

## Rough cut (2026-12-01)
- All 36 drafts downloaded → `drafts/<shot>.mp4` (640×360, 24 fps, 8 s, Flow audio).
- `build/cut.py` is the whole edit: EDL (in/out per shot, Nepali subtitles, inserts) → `edit/assets/` (1080p lanczos
  upscale, one grade + grain + vignette, green phones keyed with the real app recording, perspective-tracked) →
  `edit/index.html` (HyperFrames). `python -I build/cut.py html` rebuilds only the HTML.
- Mangsir phones get generic fills (no brand): payment-tick screenshot (A3a), a scrolling chat of screenshots
  (A3b), a call screen (A4a).
- App inserts are hostel-side only. `m5_a_rcpt` and `m5_b_reminder` are **resident** screens → replaced:
  B2b uses `m5_a_rcpt2` (warden approves the claim, receipt goes), B4b `m5_b_qr`, B5 `m5_b_cash`,
  B6a `overall` then `m5_d_reports`, B1 `m5_a_bill` (Mangsir payments list). `m5_d_reconcile` unused for now.
- Music (temp, CC BY 4.0 — credit if kept): "Sarangi (ambient/soundscape)" by psubhashish, "Serene Acoustic
  Guitar Melodies" by LolaMoore (Freesound). Part 1 has no music. SFX from the earshot bank.
- Length came out ~2 min (dialogue needs its time); trim after the owner's review.

## Downloads — done (history)
In `C:\Users\Aanand\Downloads\` as `<Flow_title>_<hash>.mp4`: E4, E3, E2, E1, B7, B6b, B6a, B5, B4b, B4a,
B3c, B3b, B3a, B2b, B2a. The editor's "Next media" order is newest-first, so the next clip is B1.
Method (editor page, viewport 1536×674): JS-click the button `aria-label="Next media"`, wait 3 s, click
Download at (1212, 38), wait 1 s, click "360p Original size" at (1254, 141), wait 2 s. Batches of 8.

## Next, in order
1. Finish downloads (B1 → H1; skip the three discards).
2. Move them to `marketing/video/flow-film/drafts/` named by shot ID (`A1a.mp4` …). D: has ~34 GB free.
3. Rough cut in HyperFrames (16:9 1080p): shot order per PROMPTS.md; keep Flow's own voices and ambience;
   key the real app clips into the green phones ("through the glass" push-in); supers for मंसिर १ / hinge
   line / पुस १ / feature labels; end card on the house shader background (marketing/video/lib/bg) with
   CTA; temporary music bed. Check trial + import wording against the live app before the CTA.
4. Owner watches the cut → pick hero shots → 720p regenerations → "1080p Upscaled" downloads → swap in.

## v2 (owner notes on the v1 rough cut, 2026-12-01)
- v1 felt slow, the problem wasn't clear, too little speech, only payments shown, HostelPalika not highlighted.
- v2 = a narrator through the whole film (`NARRATION.md`, voice lines in `build/narration.json`;
  `python -I build/cut.py voice` voices missing lines into `edit/assets/vo/`, 1.1×, −16 LUFS).
- **No app screens** (owner): Part 2 says what HostelPalika fixes over the story shots, with a small ✓ tag
  (HostelPalika mark + label, `tag` in narration.json). Green phones get a plain HostelPalika ✓ fill. App inserts
  and the push-in are retired; E1–E3 carry features (notices, staff logins, branches).
- Voice: **Kamal** (Y8dWM5eTBdQsK8NNi92Y), 1.15×, −13 LUFS; Flow sound ducks to .25 and music to .15 under him;
  character-line shots at 1.6 (`DLG_VOL`). End card says the Google Play / hostelpalika.com line (n29).
- Ilam regenerated as the Kanyam tea stall (A2a, A2b, B3c; 24 credits, ~714 left). Old takes kept as
  `drafts/*_hill.mp4`. A2b had a fake channel logo drawn top-left → `delogo` via the EDL `pre` field.
  B3a/B3b are out of the cut.
- On-screen text is all English (owner): subs from narration.json `en`, English tags/supers/end card; the
  end card carries Google's official badge (`assets/google-play-badge-src.png`, trimmed into edit/assets/img).
