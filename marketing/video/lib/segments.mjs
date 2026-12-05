// Cut each phone scene's footage out of the 30fps recordings into one mp4, and map the
// logged touches into scene time so the composition can draw a finger where it happened.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";

const CFR = new URL("../assets/cfr/", import.meta.url);
const RAW = new URL("../assets/raw/clips/", import.meta.url);
export const CROP_TOP = 60; // Android status bar; the phone frame draws its own
const p = (u) => decodeURIComponent(u.pathname).replace(/^\/([A-Z]:)/, "$1");

const probe = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());

// Phone B records 720×1640; phone A (1080×2340) is scaled to 720 wide (nothing cut at the sides) and its
// bottom row is smeared down to 1640, so its 30 fps copy and its logged touches share one 720×1640 space.
const dims = new Map();
function rawSize(clip) {
  const f = p(new URL(`${clip}.mp4`, RAW));
  if (!dims.has(clip)) dims.set(clip, existsSync(f)
    ? execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", f]).toString().trim().split(",").map(Number)
    : [720, 1640]);
  return dims.get(clip);
}
function ensureCfr(clip) {
  const out = p(new URL(`${clip}.mp4`, CFR));
  if (existsSync(out)) return;
  const [w, h] = rawSize(clip), sh = Math.round((h * 720) / w / 2) * 2;
  // the smeared band is blurred sideways: a raw smear turns any sheet or list crossing the last row into
  // barcode-like stripes (M3 owner note, 2026-11-24)
  const fit = sh >= 1640 ? "crop=720:1640:0:0"
    : `pad=720:1640:0:0,fillborders=bottom=${1640 - sh}:mode=smear,split[m][b];[b]crop=720:${1640 - sh}:0:${sh},gblur=sigma=30:steps=2[bb];[m][bb]overlay=0:${sh}`;
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", p(new URL(`${clip}.mp4`, RAW)), "-vf", `fps=30,scale=720:${sh}:flags=lanczos,${fit}`,
    "-an", "-c:v", "libx264", "-crf", "14", "-preset", "medium", "-pix_fmt", "yuv420p", out]);
}

// How much each 30 fps frame differs from the one before (cached beside the copy). The demo shoot's tap
// logs drift up to ~1.5 s from the video, so with `film.snap = [before, after]` each tap moves to the
// biggest change in that window around its logged time (the screen answers ~0.12 s after the finger).
function changes(clip) {
  const f = p(new URL(`${clip}.scene.json`, CFR));
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const out = spawnSync("ffmpeg", ["-v", "error", "-i", p(new URL(`${clip}.mp4`, CFR)), "-vf", "scale=120:-2,select='gte(scene,0)',metadata=print:file=-", "-f", "null", "-"],
    { maxBuffer: 1 << 28 }).stdout.toString();
  const list = [];
  let t = 0;
  for (const l of out.split("\n")) {
    const m = l.match(/pts_time:([\d.]+)/), sc = l.match(/scene_score=([\d.]+)/);
    if (m) t = +m[1];
    if (sc) list.push([t, +sc[1]]);
  }
  writeFileSync(f, JSON.stringify(list));
  return list;
}
function snapTap(clip, t, [a, b]) {
  const c = changes(clip).filter(([x]) => x >= t + a && x <= t + b);
  const best = c.reduce((m, x) => (x[1] > m[1] ? x : m), [t, 0]);
  return best[1] > 0.004 ? best[0] - 0.12 : t;
}

function touches(clip, lag, snap) {
  const f = p(new URL(`${clip}.touches`, RAW));
  if (!existsSync(f)) return [];
  const [w] = rawSize(clip), k = 720 / w, dx = 0;
  return readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => {
    const [t, kind, ...n] = l.trim().split(/\s+/);
    const [x1, y1, x2, y2, ms] = n.map(Number).map((v, i) => (i === 4 ? v : i % 2 ? v * k : v * k - dx));
    return kind === "tap" ? { t: snap ? snapTap(clip, +t, snap) : +t + lag, kind, x1, y1 } : { t: +t + lag, kind, x1, y1, x2, y2, dur: ms / 1000 };
  });
}

// Retime the ranges so the scene's footage lasts `target` seconds; short footage holds its last frame.
// `film.dir` is the film project's URL (cuts land in its assets/video), `film.config` the file whose
// edits invalidate them, `film.lag` the adb touch lag.
export function buildScene(scene, target, film) {
  const out = p(new URL(`assets/video/${scene.id}.mp4`, film.dir));
  const raw = scene.segs.reduce((a, s) => a + (s.decimate ? 0 : (s.to - s.from) / s.speed), 0);
  if (raw > 0) {
    const k = raw / target;
    scene = { ...scene, segs: scene.segs.map((s) => ({ ...s, speed: Math.min(4, Math.max(0.75, s.speed * k)) })) };
  }
  const inputs = [], filters = [];
  scene.segs.forEach((s) => ensureCfr(s.clip));
  scene.segs.forEach((s, i) => {
    inputs.push("-ss", String(s.from), "-to", String(s.to), "-i", p(new URL(`${s.clip}.mp4`, CFR)));
    const dec = s.decimate ? "mpdecimate=hi=64*12:lo=64*5:frac=0.33," : "";
    // blur boxes [x, y, w, h, fromSrc?, toSrc?] in recording px / source seconds (phone numbers on lists)
    let src = `[${i}:v]`;
    (s.blur || []).forEach(([x, y, w, h, a = s.from, b = s.to], j) => {
      const en = `between(t,${(a - s.from).toFixed(2)},${(b - s.from).toFixed(2)})`;
      filters.push(`${src}split[b${i}_${j}a][b${i}_${j}b];[b${i}_${j}b]crop=${w}:${h}:${x}:${y},boxblur=8:3:4:3[b${i}_${j}c];[b${i}_${j}a][b${i}_${j}c]overlay=${x}:${y}:enable='${en}'[b${i}_${j}]`);
      src = `[b${i}_${j}]`;
    });
    filters.push(`${src}${dec}setpts=(N/30/TB)/${s.speed},crop=720:1640-${CROP_TOP}:0:${CROP_TOP},fps=30[v${i}]`);
  });
  const fresh = existsSync(out) && statSync(out).mtimeMs > statSync(film.config).mtimeMs
    && Math.abs(probe(out) - target) < 0.05;
  if (!fresh) {
    const concat = scene.segs.map((_, i) => `[v${i}]`).join("") + `concat=n=${scene.segs.length}:v=1:a=0,tpad=stop_mode=clone:stop_duration=${target}[out]`;
    execFileSync("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", [...filters, concat].join(";"),
      "-map", "[out]", "-t", String(target), "-c:v", "libx264", "-crf", "15", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]);
  }
  const videoDur = probe(out);

  // touches: only for plain (non-decimated) ranges, where source time maps linearly
  const marks = [];
  let offset = 0;
  for (const s of scene.segs) {
    const len = s.decimate ? null : (s.to - s.from) / s.speed;
    if (!s.decimate) for (const t of touches(s.clip, film.lag, film.snap)) {
      if (t.t < s.from || t.t > s.to) continue;
      marks.push({ ...t, t: offset + (t.t - s.from) / s.speed, dur: t.dur ? t.dur / s.speed : undefined, clip: s.clip, src: t.t });
    }
    offset += len ?? videoDur - offset; // a decimated range is always a scene's only range
  }
  // scene time of a moment in a source clip (first plain range that holds it)
  const ranges = [];
  let off = 0;
  for (const s of scene.segs) { if (!s.decimate) ranges.push({ ...s, off }); off += s.decimate ? 0 : (s.to - s.from) / s.speed; }
  const srcAt = (clip, t) => { const r = ranges.find((r) => r.clip === clip && t >= r.from && t <= r.to); return r ? r.off + (t - r.from) / r.speed : 0; };
  const toSrc = (local) => { const r = ranges.find((r) => local >= r.off && local < r.off + (r.to - r.from) / r.speed) || ranges[ranges.length - 1];
    return [r.clip, Math.min(r.to, r.from + (local - r.off) * r.speed)]; };
  const cfr = (clip) => p(new URL(`${clip}.mp4`, CFR));
  return { file: `assets/video/${scene.id}.mp4`, videoDur, touches: marks, srcAt, toSrc, cfr };
}
