# Demo film — narration and pace rules (owner, 2026-11-24)

Binding for every module of the app demo video (M1–M10, the intro/outro and the role cuts). They replace the
older "mid-short, one sentence per screen, footage at ≤ ~2×" pacing. Read this before writing any script.

## What the video is for
- It **teaches**. Someone watching learns how to use each feature: what it is, why it helps them, and how it
  works, step by step.
- It makes hostel admins and residents **curious** to use the platform, because it works in their favour.
- It is not a feature list read out quickly. "Just speaking, speaking, showing screens super fast" is what M4 v1
  did wrong.

## Narration
- **Explain in simple, complete sentences**, the way a person explains to a friend. Never read out bullet points.
- **Vary how each feature opens.** Don't put a question on every screen:
  - sometimes a question a viewer would ask, answered right after ("नयाँ रेजिडेन्ट कसरी जोडिन्छन्?");
  - sometimes a curiosity hook ("What if residents could fill the form themselves?");
  - sometimes a plain, informative start.
- Cover the **why** (what it saves or protects for them) and the **how** (the workflow in the order a user lives
  it).
- Spoken Nepali with common English words in Devanagari (पेमेन्ट, रेजिडेन्ट, अप्रुभ). Sunita's voice. Check every
  voiced line with ElevenLabs speech-to-text and re-voice any word that comes back wrong.

## Pace and sync
- **No time limit.** A feature takes as long as it needs to be understood.
- **Medium, calm pace.** Screens move slowly enough to follow (about 1×), with **no fast cuts**. Not dragging
  either: explain calmly, as far as needed, then move on.
- Footage may speed up only through typing or waiting, never through the steps being explained.
- **Keep the sequence in sync.** Write the narration in the order things happen on screen, then plan one beat per
  sentence, so each sentence is heard while its step is on screen. Voice step by step, or place lines on their
  events, wherever one long line would drift.

## Process
1. Write the script table first: section, opening (question, hook or informative), the explaining sentences in
   Nepali, the English subtitle, and the screen or step under each sentence.
2. Show it to the owner and wait for their OK before voicing.
3. Voice, then check every line with speech-to-text.
4. Cut the footage to the voice, build, look at snapshots, render, then send a 720p preview.

The look rules still hold: portrait 9:16, the app fills the frame, white ground with a green glow and dot grid,
never dark, brand green only. Also: close-ups on buttons we press, tick cards that close each section, `side` when
two roles act, privacy blurs. Those are in the memory note `demo-film-edit`, and every module's lessons are in
`EDIT_LESSONS.md` beside this file. Read both before writing a script.

## Owner notes on M5a (2026-11-25) — binding for every module from now on
The viewer knows **nothing** about HostelPalika. One watch must make the platform clear. Be "super serious" about
what is said and how it is explained.
- **Complete, simple sentences, one after another.** Nothing that sounds half-spoken or clipped. M5a sounded
  "super confusing": broken phrases, workflow not briefed in a simple way.
- **Explain every screen we open, in plain words**, before or while the hand acts: where it is (which tab or
  button), what the list shows, and what each mark on it means. Owner's example (M5b cash): don't say a bare
  "resident ले काउन्टरमै पैसा तिरे"; say it warmly ("resident ले तपाईंलाई सिधै नगद दिनुभयो भने…"), then "Payments
  ट्याब वा Collect बटन थिच्नुहोस्; यहाँ यो महिना नतिरेका सबै resident को सूची आउँछ। माथि मङ्सिर ५, कात्तिक १
  रातो रङमा छन्: त्यो महिना त्यति जनाको पैसा आउन बाँकी छ भन्ने हो।"
- **Two users at work → always two screens side by side** (compulsory). Show the relation: what one does and what
  the other sees.
- **One minimal step tracker shows how the feature works** (owner, same day, clarified): a thin row of connected
  dots at the top, one dot per step of the flow (e.g. booking: Resident sends → Hostel confirms within 24 h → else
  auto-cancelled), done = green, current = soft pulse, a short label under it. Small and quiet, only just visible:
  no big explainer graphics. The weight of the film is the **narration, the explanation and its sync with the
  screen**: what is said must be what is on screen at that moment.
- **Voice at 1.1×**, as Sunita was (audio/demo/voice.sh `atempo=1.1`), for every voice.

## Owner notes on M5a v3 (2026-11-26) — binding for every module
- **Close-ups are a spotlight, not a zoom.** The camera zoom cropped text at the frame edges; the M5a build now
  dims the rest and rings the whole component (`k: 1`, `build/m5.mjs` SPOT). A box must frame the *whole* thing the
  sentence names (all three rate rows, not two and a half).
- **A tap lands just after its verb** ("… थिच्नुहोस्" / "खोल्नुहोस्" / "छानौं"), never while it is still being said and never
  seconds later. Checked with the scratchpad `synccheck.mjs` (scribe word times vs tap times).
- **No dead stops**: no silent stretch > ~2 s where the screen holds still. Typing may run silent only briefly at 4×;
  if a step needs words (bank form), give it its own line ending on its tap.
- **Complete sentences, few commas.** Sarita pauses at every comma, so a comma-heavy line sounds like half
  sentences. Write short full sentences joined by "।"; English UI names in Latin (Sarita reads them right;
  Devanagari spellings of them get garbled).
- **No "not required / skip this part" lines.** Explain briefly and positively what the feature does.
- **Payment QR is "Fonepay QR or any payment QR"**, never "the hostel's QR"; present payment setup as easy and
  trustworthy (receipts checked against your account, money straight to you).
- **Voice at 1.15×** (`m5/voice.mjs` ATEMPO; M5b–d move to it once M5a is approved).

## Owner notes, M5a approved (2026-11-26, v6) — binding for M5b–M5d
- M5a v6 approved. Collecting rent and "paid from home" (receipt → smart scan → you check your statement → Approve)
  get their own clean sections, each step on screen with a spotlight.
- **Two phones side by side: when one phone dims so the viewer looks at the other, tuck the dimmed phone half behind
  the working one and enlarge the working phone** (instead of just fading the other to 38 %). Switch back the same way
  when the work moves to the other phone.

## Owner notes, M5b v3 approved (2026-11-26) — binding for M5c–M5d
- M5b v3 approved. Same approach as M5a v6: short complete lines, Latin UI names, spotlights, taps 0.2–0.5 s after the verb.
- **Two phones**: the working phone grows and the dimmed one tucks half behind it (`side.tuck`, on for parts b–d in
  `build/m5.mjs`); the stack sits in the **vertical centre** of the frame and the subtitle lifts above it.
- **A closing after two phones steps back** under its chips (rig: `toMini`), never back to full screen with chips on top.
- `build/m5.mjs` speeds above **4×** are capped by `lib/segments.mjs`: cut typing instead of asking for x:8/x:12 (M5b's
  x:12 drifted every later tap). Check source frames before trusting an old build's tap notes.
- Don't repeat what an earlier part already shows (M5b dropped QR collect + receipt claim: M5a v6 has them).

## Owner notes on M5c v3 (2026-11-27) — binding for M5c v4 and M5d
- **Explain the idea and the flow, not the screen.** A complex feature (inventory was the case) gets: what it is for
  and its benefit in one or two lines, then each step in the order a user does it, simply. Never just read whatever
  screen comes up next. Show benefits (reports, predicting next month's spend) with a spotlight or a small animation.
- **Plain words, no formal Nepali.** "inventory" not भण्डार; prefer the English word people actually say.
- **Cook powers are the owner's switch.** Wherever a line says the cook can mark used, buy or upload a receipt in the
  app, add that you control this from the cook permission screen.
- Don't skip a step the footage has (M5c v3 cut the eSewa → app share screens of "share a receipt").
- **M5c v4 approved (2026-11-27).** Share on the real eSewa takes; inventory as the whole flow on 18-inventory-C
  (why → each step in order → reports/next month); the Cooks switches open the kitchen section.

## Owner notes on M5d v3 (2026-11-27) — binding for every module
- **Neutral, polite, positive words.** Never frame a feature by a conflict ("बहस", "झगडा", "quarrel", "argument"); say what
  it gives ("हिसाब सधैं स्पष्ट रहन्छ", "सबैलाई भरोसा हुन्छ"). Use the polite form for people ("सक्नुहुन्छ").
- **Optional features are offered, never pushed.** Open with the need: "… check गर्न चाहनुहुन्छ भने … प्रयोग गर्न सक्नुहुन्छ"
  (Reconcile: if you want to check that every amount in your bank or eSewa matches the account here). Then why it helps,
  then how it works. Never only the how.
- **M5d v3b approved (2026-11-27).** Records: statement on both phones, hostel statement + filters, Expenses totals and staff cash box, Reconcile offered as an option, Reports + PDF exports. Full render `renders/m5d-records-v3b.mp4`.

## Owner notes on M9 v2 (2026-11-28) — binding for every module
- **Every feature starts from Home**: show the path (Home → More → Billing) before working on the screen.
- **Explain every outcome**, not only the happy path (trial ends: fits in Free / bigger → buy or remove in the grace /
  neither → read-only, and how it opens again). Read dates off the screen ("Mangsir 4 to Mangsir 7").
- **No silent holds**; keep section joins short.
- **Web footage at its own pixels**, zoomed onto the action area (≥ 1×, about 1.4×), never shrunk into a small window.
- One explanation per flow: don't repeat a flow that is the same (buy and renew = one section).
