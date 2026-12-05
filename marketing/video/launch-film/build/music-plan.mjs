// node build/music-plan.mjs <out.mp3> — ElevenLabs music from a section plan timed to the film's beats
import { readFileSync, writeFileSync } from "node:fs";
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/)
  .filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const S = (section_name, duration_ms, positive_local_styles, negative_local_styles = []) => ({ section_name, duration_ms, positive_local_styles, negative_local_styles, lines: [] });
const plan = {
  positive_global_styles: ["premium tech product launch", "instrumental", "sleek glossy electronic", "deep warm sub bass", "glassy synth plucks", "airy shimmering pads", "crisp modern percussion", "confident", "curious", "120 bpm"],
  negative_global_styles: ["vocals", "singing", "choir", "silence", "lo-fi", "acoustic guitar", "aggressive dubstep"],
  sections: [
    S("burst", 4100, ["starts instantly at full presence", "airy impact on the first beat", "shimmering swell", "sparkling glassy arpeggio", "tight beat enters at 2 seconds"], ["slow fade in", "quiet intro"]),
    S("drive", 3900, ["driving beat", "wide pads", "strong forward motion", "rising energy", "whooshing movement"]),
    S("build", 3600, ["tension build", "fast ticking hi-hats", "rising synth riser climbing in pitch", "last second pulls back to suspended shimmer with a sharp rising swell"]),
    S("outro", 9400, ["opens with one big bright cinematic impact hit", "then warm uplifting confident groove at lower intensity", "soft pulse", "warm pads", "gentle plucks", "room for voices", "resolves on a final soft hit near the end with a short reverb tail"], ["build up", "drop"]),
  ],
};
const r = await fetch("https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128", {
  method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ composition_plan: plan }) });
if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
writeFileSync(process.argv[2], Buffer.from(await r.arrayBuffer()));
console.log("ok");
