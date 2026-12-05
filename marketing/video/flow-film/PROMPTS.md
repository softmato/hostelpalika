# हिसाब मिलेन — Google Flow prompt pack (locked story, 2026-11-30)

**Idea:** everyone in the hostel is honest — owner, wardens, residents, families. What fails them is the
notebook and the screenshots. Nobody is ever the bad guy.
**Hinge line:** "तपाईं गलत हुनुहुन्न। कापी सानो भयो।"
**Goal:** an owner / admin / warden sees their own month in the first half, their next month in the second,
and thinks "I have to try this."

Flow project: "Hisab Milena - HostelPalika film" (flow.google.com/u/1/project/7d3e0cca-a7a4-4bcd-b33f-4d2548038e14).
Format 16:9. Model Omni 1.2 Flash. Drafts 360p ×2; approved shots regenerated 720p.

## Rules
- No villain. Residents and families always pay; awkwardness and mess are the enemy.
- No black screens. The hook and the hinge play over pictures.
- No text in any generated frame; lines and labels go in as supers in the edit.
- Every phone that carries the app is **solid flat chroma-key green, facing the camera, steady 2–4 s,
  at least a third of the frame**. Admin screens only.
- Each take is 8 s; the edit keeps the best 2–3 s (AI tells show in long holds).
- One grain + grade + vignette over every shot in the edit; real recorded SFX under Flow's voices.

## Visual grammar
| | मंसिर (before) | पुस (after) |
|---|---|---|
| Light | cold tube light, one bare bulb, night | low golden winter sun, warm lamps |
| Camera | handheld, close, 50 mm, shallow | tripod or slow dolly, wider 28–35 mm |
| Framing | off-centre, cluttered, frames-in-frames | centred, symmetrical, open space |
| Cut | fast, sound overlaps | longer holds |
| Sound | pings, beeps, knocks, no music | birds, pressure cooker, soft sarangi |
Every पुस shot repeats its मंसिर shot's exact camera position.

## Style lines (paste at the end of every prompt)
**STYLE:** Photorealistic live-action film, real Nepali people with natural skin texture, pores and imperfections, no beauty retouching, shot on ARRI Alexa 35 with vintage anamorphic lenses, real Kathmandu locations, practical lighting, subtle 35mm film grain, 16:9. No on-screen text, no subtitles, no captions, no logos, no music.
**MANGSIR:** Natural, clean, true-to-life evening light, slightly cool and a little busy but well lit and trustworthy, never dark, moody or horror-like; real hostel lighting (tube light plus daylight from windows), soft natural contrast, handheld 50mm with gentle natural movement, shallow depth of field.
Owner note 2026-11-30: the first A1a felt like horror (dim, whispering). Problems are shown lightly and
honestly; nobody whispers or looks scared. The app is the bright, calm answer.
**POUSH:** Warm grade, golden low winter sun or warm tungsten lamps, soft contrast, camera on a tripod or slow smooth dolly, 28–35mm.

## Cast (Flow Characters — owner rules: all younger, a real Nepali mix, not all hill faces)
Hari dai 36, Chhetri (owner, both hostels) · Kamala didi 34 (girls hostel warden, twelve years) · Suraj 28
(boys hostel warden) · Anisha 19, Brahmin, naturally beautiful (girls hostel resident) · Rohan 20 (boys hostel
resident) · Bikash 25, Brahmin (Anisha's brother, Ilam tea gardens).

## Hook — sound-synced macro cascade (MANGSIR)
Cut on each sound, accelerating; H5 holds. Any hostel admin knows these sounds.
- **H1** — Extreme macro at night: an old phone lying face down on a worn wooden desk vibrates and creeps sideways next to a red cloth-bound ledger, light leaking from under its edges. Audio: phone buzzing on wood.
- **H2** — Extreme macro: a finger presses the equals key of an old plastic calculator, digits blurred. Audio: calculator beep.
- **H3** — Extreme macro: knuckles knock softly on a wooden hostel door, paint chipped. Audio: two soft knocks.
- **H4** — Extreme macro: a ballpoint pen scratches out a number in a red ledger and rewrites it, ink and paper texture, handwriting out of focus. Audio: pen scratch.
- **H5** `Kamala` — Close-up: Kamala in a dark hostel corridor, her face lit only by her phone's glow from below, the light flickering as messages arrive; she closes her eyes for one breath. Audio: message pings stacking up.

## Prologue
- **P1** — Aerial drone at winter dawn over the Kathmandu valley: dense rooftops with black water tanks, prayer flags, clotheslines, haze in the streets, the snow-covered Langtang Himalaya glowing pink-gold. The drone glides forward and descends toward a narrow lane. Ambient: temple bells, first traffic. (natural dawn light)
- **P2** `Hari` — Hari rides an old red scooter through crowded morning traffic in a narrow Kathmandu street; tracking shot alongside at his height, then he passes the lens. Ambient: horns, engines. (natural light)

## Part 1 — मंसिर (MANGSIR)
- **A1a** `Kamala` — Tight profile of Kamala standing outside a hostel room door in a dim corridor, rehearsing a sentence under her breath, then knocking softly. Shallow focus, door number blurred.
- **A1b** `Kamala Anisha` — Shot from inside the room through the gap of the opening door (frame within a frame): Anisha opens it; Anisha says gently in Nepali: "दिदी, दाइले आज पठाउनुहुन्छ रे।" (Didi, daile aaja pathaunuhuncha re.) Kamala answers kindly: "हुन्छ नानी, हुन्छ।" (Huncha nani, huncha.) Both smile, a little awkward. Nobody is upset.
- **A2a** `Bikash` — Aerial shot at morning pulling in toward a small figure on a ridge of endless green tea rows in Ilam, snow peaks far behind: Bikash taps his phone (screen not visible). (natural morning light, open and vast)
- **A2b** `Bikash` — Medium shot on the tea ridge: Bikash, phone to his ear, says warmly in Nepali: "दिदी, पठाएँ है।" (Didi, pathaye hai.)
  Flow's policy filter refused the line "अनिशाको फी पठाएँ" twice (a named person + "fee" on a phone call);
  keep money words out of spoken lines, let the picture and the app insert carry the payment.
- **A2c** `Kamala` — Close in a cramped hostel corridor: Kamala, phone to her ear, scrolls with her other thumb, worried, and says: "खै भाइ… हेरेर भन्छु है।" (Khai bhai… herera bhanchhu hai.)
- **A3a** `Suraj Rohan` — Low wide angle in a cramped boys hostel common room: four young men queue in front of Suraj's small desk, each holding his phone out toward him like a wall of screens (screens solid chroma-key green); Rohan, at the front, says cheerfully in Nepali: "दाइ, मेरो त हिजो नै!" (Dai, mero ta hijo nai!) The others talk at once, friendly.
- **A3b** `Suraj` — Top-down over Suraj's hands at the desk: he scrolls endlessly through his phone (screen solid chroma-key green), thumb flicking, a pile of handwritten slips beside it.
- **A3c** `Suraj Rohan` — Suraj looks up, laughs helplessly and opens his palms; the boys laugh with him. Warm, comic, nobody upset.
- **A4a** — Night, overhead shot of an owner's desk under one bare bulb, the camera slowly rotating clockwise: red ledger, a small worn diary, calculator, loose slips, a steel glass of cold milk tea, a phone face up on speaker (screen solid chroma-key green), two pairs of hands turning pages.
- **A4b** `Hari Kamala` — Night two-shot at the desk, both exhausted: Hari adds on the calculator twice and says quietly in Nepali: "हिसाब मिलेन।" (Hisab milena.) Kamala rubs her eyes: "भोलि फेरि हेरौं दाइ।" (Bholi pheri herau dai.) They look at each other and almost laugh — a team, too tired to argue.
- **A4c** — Slow push-in on a red ledger page full of handwritten numbers, crossed out and rewritten, all out of focus, under a bare bulb.
- **A5** `Kamala` — Midnight, wide static shot of an empty narrow Kathmandu lane under an orange sodium streetlight, tangled wires overhead: Kamala walks home alone; her phone buzzes, she looks at it, sighs and keeps walking. She is small in the frame.

## Hinge
- **T1** — Time-lapse from night to dawn over Kathmandu rooftops: stars fade, the sky turns gold, the Himalaya catches first light. Supers in the edit: "तपाईं गलत हुनुहुन्न।" → "कापी सानो भयो।" → "पुस १". The ledger-slam sound starts it.

## Part 2 — पुस (POUSH; build each from its Part 1 frame)
- **B1** `Kamala` (from P1) — Golden morning on a hostel rooftop with water tanks and drying clothes: Kamala sips tea from a steel glass and holds her phone toward the camera, screen solid chroma-key green, smiling slightly. → push-through `m5_a_bill` "बिल आफैं गयो"
- **B2a** `Kamala` (from A1a) — Same corridor in morning sun: Kamala walks past the same door without stopping, relaxed.
- **B2b** `Kamala Anisha` (from A1b) — Through the door gap again: Anisha leans out happily: "दिदी, दाइले पठाउनुभयो!" (Didi, daile pathaunubhayo!) Kamala lifts her phone toward camera, screen solid chroma-key green: "आइसक्यो नानी।" (Aaisakyo nani.) → push-through `m5_d_reconcile` → `m5_a_rcpt`
- **B3a** `Bikash` (from A2b) — Tea ridge in bright sun: Bikash calls: "दिदी, पठाएँ है—" (Didi, pathaye hai—)
- **B3b** `Kamala` (from A2c) — Sunlit corridor: Kamala, phone to ear, smiling: "आइसक्यो भाइ, अनिशालाई रसिद पनि गइसक्यो।" (Aaisakyo bhai, Anisha lai rasid pani gaisakyo.)
- **B3c** `Bikash` — Bikash laughs, pockets his phone; the drone rises up and away over endless tea gardens to the snow peaks. The film's biggest nature shot.
- **B4a** `Rohan` (from A3a) — Same low angle, the common room empty and sunlit: Rohan, a football under his arm, scans a QR sticker on the door frame with his phone and walks on.
- **B4b** `Suraj` (from A3b/c) — Suraj at his desk with tea; his phone chimes, screen solid chroma-key green facing camera; without looking up he says: "आइसक्यो!" (Aaisakyo!) → push-through `m5_a_collect`
- **B5** `Hari Kamala` — Daytime symmetrical two-shot at the office door: Kamala hands Hari a rubber-banded bundle of rupee notes; he taps his phone, screen solid chroma-key green facing camera; easy smiles. → push-through `m5_b_cash`
- **B6a** (from A4a) — Same overhead desk at 6 pm, camera still: warm lamp, the red ledger closed and pushed aside, tea steaming, a hand holding a phone, screen solid chroma-key green. → push-through `branches`/`overall` → `m5_d_reports`
- **B6b** `Hari Kamala` (from A4b) — Hari leans back, relieved: "हिसाब मिल्यो।" (Hisab milyo.) Kamala picks up her bag and smiles: "सधैं मिल्थ्यो दाइ… अब देखिन्छ मात्र।" (Sadhai milthyo dai… aba dekhinchha matra.)
- **B7** `Kamala` (from A5) — Same lane at golden hour, wide static: Kamala walks home with a bag of vegetables, laughing on the phone with her family.

## Close (POUSH)
- **E1** — Pokhara, a girls hostel terrace at golden hour, Phewa Lake and Machhapuchhre behind: a young woman warden in her 30s hears her phone chime, glances and smiles.
- **E2** — Chitwan, the veranda of a boys hostel among green rice fields at sunset: a young owner in his 30s with tea; his phone chimes; he smiles.
- **E3** — Dharan, a boys hostel rooftop at dusk with green hills: a young male warden takes cash from a student and taps his phone; they fist-bump.
- **E4** — Aerial drone at blue hour over the Kathmandu valley: hostel windows light up one by one, Swayambhu lit on its hill. Slow rising pull-back.
- End card (edit, house shader background): *होस्टल चलाउने नयाँ र विश्वासिलो तरिका* → logo → **आजै फ्री ट्रायल सुरु गर्नुहोस्** + Play Store + hostelpalika.com, small: *भइरहेका रेसिडेन्ट एकैचोटि थप्नुहोस्* (check trial + import wording against the live app first).

## Real app footage (`demo-film/assets/video/`, checked clip by clip in the edit)
"Through the glass": the camera pushes into the green phone, the real clip fills the frame 1.5–2 s, then back
out to the face. One feature per moment, 2–3 words of Nepali super.
`m5_a_bill` बिल आफैं गयो · `m5_b_reminder` रिमाइन्डर आफैं गयो · `m5_d_reconcile` पेमेन्ट आफैं मिल्यो ·
`m5_a_rcpt` रसिद आफैं गयो · `m5_a_collect` QR पेमेन्ट सेभ · `m5_b_cash` क्यास हस्तान्तरण रेकर्ड ·
`branches`/`overall` दुवै होस्टल एकै ठाउँ · `m5_d_reports` रिपोर्ट एक ट्यापमा. Never `applock`.

## Cuts
Master ~90 s · 30 s: H → A3 → A4 → T1 → three push-throughs → CTA · 15 s: A4b → T1 line → B6b → CTA.

## v2 proposed replacements — Ilam (owner 2026-12-01: "the boy standing on top of the hill doesn't feel real")
The hilltop pose, the drone flying into his face and the postcard ridge read as staged. Ground Bikash in real
Kanyam life: a roadside tea stall he runs, people around him, eye level. 360p ×1 first (8 credits each).
- **A2a′** `Bikash` — Early morning at a small roadside tea stall in Kanyam, Ilam, eye-level handheld, light mist drifting over the tea rows behind: Bikash in a fleece jacket and scarf pours milk tea from an aluminium kettle into steel glasses for two local customers on a wooden bench; a motorbike passes on the road; a woman tea picker with a doko basket walks by. He wipes his hands, takes out his phone and taps it (screen not visible). Ambient: kettle, birds, motorbike, distant chatter. (soft natural morning light)
- **A2b′** `Bikash` — Medium close at the same stall, steam from the kettle in the foreground: Bikash, phone to his ear, glances at a customer and says warmly in Nepali: "दिदी, पठाएँ है।" (Didi, pathaye hai.) Tea rows and mist soft behind him, people moving.
- **B3a′** `Bikash` (from A2b′, POUSH) — The same stall in bright winter sun, busier, a schoolkid buying biscuits: Bikash, phone to his ear: "दिदी, पठाएँ है—" (Didi, pathaye hai—)
- **B3c′** `Bikash` — Bikash laughs, pockets his phone and hands a glass of tea to a customer; the camera rises slowly from the stall roof over the endless tea gardens of Kanyam toward the distant snow peaks, the stall and the road small below. The film's biggest nature shot.
