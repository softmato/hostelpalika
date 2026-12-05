// node build/build.mjs — build/film.html + audio cues → launch-film/index.html
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const R = (p) => new URL(p, import.meta.url);
const A = JSON.parse(readFileSync(R("./audio.json"), "utf8"));
const GLY = JSON.parse(readFileSync(R("./glyphs.json"), "utf8"));
const STT = JSON.parse(readFileSync(R("./stt.json"), "utf8"));
const DURATION = 60.6;
// the cut in film.html runs on its own clock (tl); three new sections are spliced in on the master clock.
// HOLDS must match film.html: [tl time, length]. toM maps a tl time to the master clock.
const HOLDS = [[19.0, 3.4], [28.4, 5.2], [38.02, 3.4]];
const toM = (t) => t + HOLDS.filter(([o]) => t >= o).reduce((a, [, l]) => a + l, 0);

// ── voice cues (tl seconds); a line with no voiced file yet is skipped ──
const VO = { v1: .10, v2: 2.40, v3: 4.30, v4: 7.00, s1: 9.75, f1: 14.15, f2: 19.15, f3: 24.15, f4: 29.6, f5: 33.55, f6: 38.2, v5: 40.45 };
const VO_NEW = { w1: 19.1, b1: 31.95, m1: 46.7 };   // master seconds: wheel, brief cards, more inside
const NAMES = { n_aswin: 43.15 };                   // tl: Aswin says the name on the white card, then the chorus
const TAG = 44.6;
// word start on the master clock, from the scribe timings (prep.py cuts at start-0.04 and speeds 1.08x)
const wordAt = (id, cue, has) => { const r = STT[`${id}_raw.mp3`], w = r.words.find((x) => x[0].includes(has));
  if (!w) throw new Error(`${id}: no word "${has}"`); return +(cue + (w[1] - Math.max(0, r.start - 0.04)) / 1.08).toFixed(3); };
const TW = ["भाडा", "सेकेन्ड"].map((h) => wordAt("w1", VO_NEW.w1, h));
const TB = ["हरेक", "बैंक", "लेट", "सबै"].map((h) => wordAt("b1", VO_NEW.b1, h));
// ── sound effects: [time, file, volume] (mirrors the taps / pops / entries in film.html) ──
const tap = (t) => [t, "tap", .32], pop = (t) => [t, "pop", .2], wh = (t, v = .16) => [t, "whoosh", v], sw = (t, v = .14) => [t, "swish", v];
const FX = [
  [0, "rise", .18], wh(.08), [1.04, "pop", .3], [1.1, "twinkle", .12], wh(2.12, .14), [2.34, "glass", .22], tap(3.6), sw(4.02, .18), [4.1, "plink", .12], [4.22, "plink", .1],
  [4.5, "shimmer", .12], wh(5.06, .24), [5.18, "glass", .12], [5.86, "glitch", .12], [6.72, "zoom", .2], [7.02, "whip", .28], sw(7.96, .16), [8.0, "count", .14], [8.9, "count", .1],
  [8.42, "reveal", .12], [9.24, "success", .18],
  // spiral
  wh(9.55, .2), [9.85, "plink", .1], [10.4, "plink", .1], [10.95, "plink", .1], [11.6, "twinkle", .12], [13.7, "whip", .22],
  // residents
  wh(14.25, .18), pop(14.75), pop(14.9), sw(15.65, .12), pop(16.2), pop(16.35), sw(17.15, .12), [17.75, "success", .12], pop(17.9),
  // collect
  wh(19.2, .18), pop(19.55), pop(19.65), pop(19.75), pop(19.85), pop(19.95), sw(20.7, .12), wh(21.1, .16),
  [21.6, "stamp", .26], [21.6, "coin", .14], sw(22.2, .12), pop(22.85), pop(23.0),
  // statement → reports
  wh(24.2, .18), pop(24.75), pop(24.9), pop(25.05), sw(25.85, .12), sw(26.15, .14), [26.6, "count", .12], tap(26.75), [27.05, "notif", .2],
  // autopilot
  wh(28.45, .18), tap(29.05), pop(29.25), sw(30.7, .16), wh(30.9, .14), [31.35, "notif", .22], pop(31.9),
  // trust: PIN + fingerprint, then support chat
  wh(33.5, .16), [33.95, "click", .2], [34.12, "click", .2], [34.29, "click", .2], [34.46, "click", .2], [34.6, "success", .16], pop(34.9), pop(35.05),
  sw(35.5, .14), wh(35.85, .14), [36.1, "plink", .14], [36.95, "notif", .2], pop(37.35),
  // ecosystem + close
  wh(38.05, .18), pop(38.3), pop(38.4), pop(38.5), pop(38.6), pop(38.7), pop(38.8), [40.5, "plink", .1], [41.15, "plink", .12], [41.95, "rise", .16],
  [42.58, "flash", .3], [42.6, "boom", .26], [42.6, "hit", .2], sw(43.0, .1), [TAG - .05, "shimmer", .14], [TAG + 2.32, "plink", .1],
];
// new sections, master seconds. Wheel ticks fall where the power4.out spin crosses each row (film.html: 19.25 → TW[0]).
const WT = [0, 1, 2, 3, 4].map((k) => 19.25 + (TW[0] - 19.25) * (1 - Math.pow(1 - (k + .5) / 5, .25)));
const FXN = [
  wh(19.05, .16), ...WT.map((t) => [t, "click", .14]), [TW[0], "success", .16], pop(TW[0]), [TW[1], "shimmer", .1],
  wh(31.85, .18), [32.15, "pop", .2], ...TB.map((t) => sw(t, .14)), [TB[3], "twinkle", .12], wh(36.65, .14),
  [46.66, "pop", .12], [46.86, "pop", .1], [47.06, "pop", .1], [47.25, "shimmer", .12], wh(47.75, .18), sw(47.95, .16), [49.6, "plink", .1],
];
const SFXLEN = { rise: 1.2, whoosh: 1, pop: .48, twinkle: .8, glass: .8, tap: .48, swish: .48, plink: .48, shimmer: 2.48, glitch: .6, zoom: .68, whip: .6, count: 1,
  reveal: 2.48, success: 1.2, flash: .8, boom: 2, hit: 1.48, notif: 1, coin: 1, toggle: .5, stamp: .8, beep: .5, click: .48 };

const clips = [];
const VOV = 1.45;   // voice +2 dB over v4 (1.15); music −3 dB under speech (.5 → .35): "voice 8, music 6"
const dur = (f) => A[f] ?? null;
const vo = [...Object.entries(VO).map(([id, t]) => [id, toM(t)]), ...Object.entries(VO_NEW)];
for (const [id, t] of vo) if (existsSync(R(`../assets/audio/${id}.mp3`)) && dur(id)) clips.push({ id, src: `assets/audio/${id}.mp3`, t, d: dur(id), vol: VOV, base: 10 });
for (const [id, t] of Object.entries(NAMES)) clips.push({ id, src: `assets/audio/${id}.mp3`, t: toM(t), d: A[id], vol: VOV, base: 12 });
clips.push({ id: "tag", src: "assets/audio/tag.mp3", t: toM(TAG), d: A.tag, vol: 1.5, base: 12 });
[...FX.map(([t, f, v]) => [toM(t), f, v]), ...FXN].forEach(([t, f, vol], i) => clips.push({ id: `fx${i}`, src: `assets/sfx/${f}.mp3`, t, d: Math.min(SFXLEN[f] ?? 1, DURATION - t), vol, base: 20 }));
const ends = {};
for (const c of clips.sort((a, b) => a.t - b.t)) { let k = c.base; while ((ends[k] ?? -1) > c.t + 1e-3) k++; c.track = k; ends[k] = c.t + c.d; }
const voiced = clips.filter((c) => c.base === 10).map((c) => [c.t, c.t + c.d]);
// music ducks under the narration, opens up between lines and on the flash
const pts = [{ t: 0, v: .44 }];
for (const [a, b] of voiced) pts.push({ t: Math.max(0, a - .15), v: .35 }, { t: b + .1, v: .35 });
pts.push(...[[42.3, .5], [42.55, .85], [43.0, .85], [43.3, .27], [TAG + A.tag + .1, .27], [TAG + A.tag + .5, .5]].map(([t, v]) => ({ t: toM(t), v })), { t: DURATION, v: .5 });
const music = `  <audio id="music" src="assets/audio/music.mp3" data-start="0" data-duration="${DURATION}" data-track-index="1" data-volume="1"
    data-automation='${JSON.stringify({ version: 1, lanes: [{ target: "volume", points: pts.sort((a, b) => a.t - b.t) }] })}'></audio>`;
const audio = [music, ...clips.map((c) => `  <audio id="${c.id}" src="${c.src}" data-start="${c.t.toFixed(2)}" data-duration="${c.d.toFixed(3)}" data-track-index="${c.track}" data-volume="${c.vol}"></audio>`)].join("\n");

// ── glass-panel feature icons (our own glyphs): the admin's money + people tools ──
const G = Object.fromEntries(Object.entries({ People: "people", Collect: "cash", Ledger: "document-text", Reports: "bar-chart", Alerts: "bell-ring", Secure: "shield-checkmark" })
  .map(([label, glyph]) => [label, GLY[glyph]]));
const XS = [100, 192, 284, 576, 668, 760];
const icons = Object.entries(G).map(([label, paths], i) =>
  `<div class="pi" style="left:${XS[i]}px;top:390px;width:68px;height:68px"><svg viewBox="0 0 24 24">${paths.map((d) => `<path d="${d}"/>`).join("")}</svg></div>` +
  `<div class="pl" style="left:${XS[i]}px;top:436px">${label}</div>`).join("\n    ");
const path = (i) => `M${-90 + i * 12} ${1990 - i * 8} C 360 ${1520 - i * 22}, 700 ${1240 - i * 25}, 1190 ${1170 - i * 22}`;
const streaks = `<defs><linearGradient id="sg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0c7a3e"/><stop offset=".45" stop-color="#2bd36f"/><stop offset=".75" stop-color="#9df5b8"/><stop offset="1" stop-color="#3ccf7c"/></linearGradient>
  <filter id="sb" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10"/></filter></defs>
  <g fill="none" stroke="url(#sg)" stroke-width="13" stroke-linecap="round" stroke-dasharray="1700">${Array.from({ length: 10 }, (_, i) => `<path d="${path(i)}"/>`).join("")}</g>
  <g id="sHi" fill="none" stroke="#e6fff0" stroke-width="30" opacity="0" filter="url(#sb)"><path d="${path(4)}"/><path d="${path(6)}"/></g>`;

const times = { names: Object.values(NAMES), tagWords: A.tag_words.map((w) => +(TAG + w).toFixed(3)), w: TW, b: TB };
let html = readFileSync(R("./film.html"), "utf8")
  .replaceAll("%DURATION%", DURATION).replace("%AUDIO%", audio).replace("%ICONS%", icons).replace("%STREAKS%", streaks)
  .replace("%TIMES%", JSON.stringify(times)).replace("%GLYPHS%", JSON.stringify(GLY))
  .replace(/%G:([a-z-]+)%/g, (_, n) => GLY[n].map((d) => `<path d="${d}"/>`).join(""));
writeFileSync(R("../index.html"), html);
console.log("index.html", clips.length + 1, "audio clips, tracks", Math.max(...clips.map((c) => c.track)), "· voiced lines", voiced.length);
