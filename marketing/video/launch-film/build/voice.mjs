// node build/voice.mjs [id ...] — eleven_v3 TTS for build/lines.json → assets/audio/<id>_raw.mp3
// (3 at a time: ElevenLabs' concurrency limit). Skips files that exist unless named.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/)
  .filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const lines = JSON.parse(readFileSync(new URL("./lines.json", import.meta.url), "utf8"));
const only = process.argv.slice(2);
const todo = lines.filter((l) => only.length ? only.includes(l.id) : !existsSync(new URL(`../assets/audio/${l.id}_raw.mp3`, import.meta.url)));
const one = async (l) => {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${l.voice}?output_format=mp3_44100_128`, {
    method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text: l.text, model_id: "eleven_v3", language_code: "ne" }) });
  if (!r.ok) return console.log(l.id, "FAILED", r.status, (await r.text()).slice(0, 200));
  writeFileSync(new URL(`../assets/audio/${l.id}_raw.mp3`, import.meta.url), Buffer.from(await r.arrayBuffer()));
  console.log(l.id, "ok");
};
for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i + 3).map(one));
