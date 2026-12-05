# Demo film — edit lessons (read with NARRATION_RULES.md before any module)

The owner's notes from each module, kept so the next module does them from the first draft. Add to this file
when a module teaches something new. Recipes: `build/m3.mjs` (approved M3 v5).

## Screen and camera
- **Close-up on every button pressed**, landing ~0.7 s before the tap and holding through it: Manage tiles
  (like M2's Rooms tile), pills, Send / Save, switches, tabs. The logged taps match the screen within ~0.15 s;
  confirm with the peaks in `assets/cfr/<clip>.scene.json`.
- **Highlight any email invite**: the field plus its line ("their login goes here", "the link lasts 7 days").
- **Trust feel:** close each section on a `tick: true` card with a reassuring fact ("Only you decide", "Their own
  login").
- **Two roles at work → `side`**, two phones side by side with Admin / Warden-style labels. When one phone's action
  shows up on the other (permissions, approvals, cash, notices), play them **in real time**:
  - both clips at 1×, with the same cuts on both;
  - A and B takes start together in rec.sh (the phones' own clocks disagree, so don't sync by them);
  - the side `ranges` total = until − at + 0.9.
- **Side by side must be said and shown clearly**: narration names left / right and what to look at, and
  `side.marks` rings that spot (the other phone dims, its label turns green).
- Phone A's bottom band is blurred by `lib/segments.mjs`. A raw smear showed "QR" stripes whenever a sheet moved.

## Narration
- Optional features (warden, cook, khata, late fine, …) open by saying owners can skip them if they don't use
  them, then explain why the feature helps and how it works.
- Write **"resident" in English letters** so Sunita says it the English way.
- Sunita's weak spots:
  - "वार्डनले" / "वार्डनलाई" at a sentence start stutters (वार्नरले, वार्डनललाई); use वार्डनको / वार्डनबाट or reword;
  - "…थिच्नुहोस्" right after an English button name gets garbled; put "बटन" before it.
  - The speech-to-text check catches these. Re-voice under a new id; never reuse an id with new text.
- **One voice file per sentence, placed on its screen event** (`placed()` in m3.mjs), so the voice can't drift
  from the screen.

## Build
- Footage plan: `cut()` in m3.mjs plays parts at 1× and typing at 2×. Idle screens are held by repeating a still
  stretch of the same take. `T(clip, s)` gives the scene time of a source moment; place lines and close-ups with it
  (`focus: { at }`, not `src`, when a stretch repeats).
- Prefix every scene id with the module (`m5_…`): `assets/video/<id>.mp4` is shared, and M3's `signin` once
  overwrote M1's.
- `config.mjs` `sentences()` never snaps cues to real pauses (it seeds its reduce with distance 0), so `C()` cues
  are text-length guesses. Use `placed()` or `ffmpeg silencedetect` where sync matters.
- Voicing:
  - ElevenLabs allows 3 concurrent requests per account, shared by every session, so voice one line at a time
    with retries;
  - `audio/demo/_ids`, `lines.json` and `subs_en.json` are shared, so read-modify-write them, and don't overwrite
    `_ids` while another session's batch is in it.
- Rendering:
  - always `npx --yes hyperframes@0.8.140` (0.9.x breaks on the assets junction);
  - C: is nearly full, so set `TEMP='E:\hf-tmp' TMP='E:\hf-tmp'`;
  - a WMI-launched render needs `set HYPERFRAMES_RENDER_DETACHED=1`: hyperframes cancels when any ancestor exits
    (`render_cancelled_parent_exited`), and WMI's host process quits after a few idle minutes;
  - a repeated still must not contain a logged swipe (it is drawn in every repeat) or the scroll itself (it jumps
    back); check a held screen's touches with `.touches` + `TOUCH_LAG`, and keep close-up boxes on the layout shown;
  - for long modules also use `-w 1` (or `HF_CAPTURE_PARALLEL_STREAM=true -w 2`) with `--frames-cache-dir` on E:.

## M4 v3 (2026-11-25) — owner's v2 review: wrong close-ups, half-broken narration, no side by side, no tracker, no mechanisms
- **Every section: overview → tracker.** The `ov` rows play over a stepped-back screen while the workflow's steps are
  drawn big, then they shrink into the quiet tracker at the top (rig `track`, auto from each row's step in the script).
- **Two people in one flow → side by side for the whole interaction** (rig `side.k` 0.6), not just the moment one
  phone reacts. Dim the phone not being talked about (rows whose screen starts `L:` / `R:`), ring the spot
  (`ring`, quiet marks), push the camera into one phone for a close read (`szoom`).
- **Rules the footage can't show get a mechanism panel** (`mech`: `booking` 24-hour confirm, `away` days-away tiles,
  `tillday` month bar), one beat per narrated line.
- **Box checker before any render:** `node m4/boxes.mjs` draws every close-up / ring / stage-zoom box on the raw frame
  at the moment it lands (`m4/boxes-N.jpg`). v2 guessed boxes from tap logs and half of them missed. Button close-ups
  frame that one button; section zooms take the whole section, never a cropped row.
- **Phone clocks are not shared.** Touch logs vs video drift per phone and jump ~5 s at the 175 s screenrecord part
  boundary, in either direction (21a: owner taps logged 5.3 s early, resident 5 s late; 23a: +4.9 after A's 175 s).
  Take every tap that matters from the screen change (`scene.json` peak − 0.12 s, or a frame strip), and pair two
  phones by one event both show (e.g. a bell badge), not by the logs.
- **A block that runs long must not play on into footage a later block shows** (the screen jumps back and a tap shows
  twice). `cut()` in build/m4.mjs now holds the last half second before that footage instead, slows typing first, and
  when a tap sits in that last half second, holds just before the tap (which also lands the tap later in its line).
  It warns when a tap is on screen twice.

## M6 v2 (2026-11-27) — rebuilt on the M5 cutter
- `build/m5.mjs` `cutter(dir)` now takes `m6` too (script `m6/script.json`); `m5/voice.mjs m6`, `m5/tools/synccheck.mjs m6`.
- **A side clip is retimed to its block** (`buildScene(..., until - at + 0.9)`): explicit side `ranges` with a long tail
  play fast (M6's cook phone ran 1.7×). Give `side: { fit: true, ranges }` (last ranges cut to the exact length), and
  give a sped-up range its speed (`[from, to, 4]`) so both phones keep the same clock.
- The cutter's `off()` takes the **first** copy of a repeated range: a line anchored on a tap inside a held still lands
  on the first copy. End the held copies before the tap (`[0, 5.1], [0.3, 5.1], [5.1, 9.5]` for a tap at 5.28).
- `V()` in build/m6.mjs anchors a line by its verb word (scribe word end + 0.3 s = the tap). Scribe sometimes spells the
  verb differently (खोल्नुहोस् → खोलोस्): match a stem (/खोल/), or the fallback is the whole line.
- Front trim now honours the first line's `early`, so tap-anchored first lines need no hand `lead`.
- Sarita slips seen: छान्नुहोस्/छान्छन् → जान्नुहोस्/ठान्छन्/छाड्छन्, a Hindi switch on "Saturday special पनि थप्न सकिन्छ",
  थिच्छन् → दिन्छन्, झ्याल → छ्याल (use "window"). Re-voice under new ids.
