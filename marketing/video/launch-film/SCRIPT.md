# HostelPalika launch film — v1 (21 s, 9:16)

Motion copied beat for beat from the owner's reference (WhatsApp Video 2026-11-28 6.54.50 AM) — only its
screen animation, full frame, no desk/monitor. Dark ground + moving green glow (the reference's own palette is
our black/green). Our assets only: HP mark, app screens, own glyphs, CC0 hostel photo.

Main voice: Aswin `9P6nFewEyR3y0aY0G6Bs` (eleven_v3, 1.08×). Ending: five library voices + Aswin.
Music: one-min film track (tech house) — opens on its drop, cuts to its own ending on the flash.

| Time | Screen (reference beat) | Voice | On screen |
|---|---|---|---|
| 0.0–2.3 | glow burst → word reveal, icon pops between the words, cursor | होस्टल चलाउने झन्झट अब सकियो। | With [HP] HostelPalika |
| 2.3–4.1 | icon drops into a tilted frosted-glass panel; cursor taps it | सबै काम अब एउटै एपमा। | Join QR · Himalaya Boys Hostel · Rooms Rent Food Notices Night SOS |
| 4.1–5.1 | words on a glow, beam flare | एक ट्यापमा सबै कुरा आँखा अगाडि। | Just Tap |
| 5.1–6.75 | our app screens fly in and form a corridor; text scrambles | (continues) | Just Tap → See It All |
| 6.75–8.0 | camera rushes in, the Payments screen flies at the camera | भाडा कसले तिर्यो, हिसाब आफैं मिल्छ। | — |
| 8.0–9.55 | glass progress pill 7% → 100% + light streaks | (continues) | RENT COLLECTED 100% |
| 9.6–10.95 | word build | एकपटक चलाएर त हेर्नुहोस्! | Smart Hostel → Smart Hostel Management |
| 11.0–12.0 | HP mark on the glow → flash to white | (music hit) | HP mark |
| 12.1–16.5 | end card; the mark pulses on each name | Kamal, Sarita, Abi, Pramisha, Ashok — "होस्टलपालिका!" one after another | HP · HOSTELPALIKA.COM |
| 16.55–19.3 | tagline words light up as said | all six together: होस्टल चलाउने नयाँ र विश्वासिलो तरिका। | (Nepali tagline) |
| 19.3–21.0 | hold | — | Now on Google Play |

Build: `node build/voice.mjs` (TTS) → `node build/stt.mjs` (scribe check) → `python build/prep.py` (cut, tempo,
unison alignment, music) → `node build/build.mjs` (film.html → index.html) →
`npx --yes hyperframes@0.8.140 render -q draft -f 15 -o renders/launch-v1-draft.mp4`.
