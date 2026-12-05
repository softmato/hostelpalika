// node build/stt.mjs — ElevenLabs scribe on every *_raw.mp3: text + first/last word time
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/)
  .filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const dir = new URL("../assets/audio/", import.meta.url);
const only = process.argv.slice(2);
const files = readdirSync(dir).filter((f) => f.endsWith("_raw.mp3") && (!only.length || only.includes(f.replace("_raw.mp3", ""))));
const out = {};
const one = async (f) => {
  const fd = new FormData();
  fd.append("model_id", "scribe_v1"); fd.append("language_code", "ne");
  fd.append("file", new Blob([readFileSync(new URL(f, dir))]), f);
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, body: fd });
  const j = await r.json();
  const w = (j.words || []).filter((x) => x.type === "word");
  out[f] = { text: j.text, start: w[0]?.start, end: w.at(-1)?.end, words: w.map((x) => [x.text, x.start, x.end]) };
  console.log(f.padEnd(20), (w[0]?.start ?? 0).toFixed(2), (w.at(-1)?.end ?? 0).toFixed(2), j.text);
};
for (let i = 0; i < files.length; i += 3) await Promise.all(files.slice(i, i + 3).map(one));
const p = new URL("./stt.json", import.meta.url); let old = {}; try { old = JSON.parse(readFileSync(p, "utf8")); } catch {}
writeFileSync(p, JSON.stringify({ ...old, ...out }, null, 1));
