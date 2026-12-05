// Films the web sidebar switching Open → Compact → Open (Settings → Appearance) on a LOCAL server with fake data only
// (this film is shown to every hostel, so a real one must never be in it).
//   BASE=http://localhost:3100 TOKEN=… SLUG=… FRAMES=<empty dir> PUPPETEER=<puppeteer-core dir> node capture.mjs
// Writes assets/clip.mp4 (1920×1080, 30 fps) and assets/cues.js (clicks and labels for index.html).
// Transitions are filmed with the page's animations slowed down, then retimed, so every frame is sharp.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { BASE, FRAMES, PUPPETEER, SLUG, TOKEN } = process.env;
const puppeteer = createRequire(import.meta.url)(PUPPETEER);
const OUT = fileURLToPath(new URL("./assets/", import.meta.url));
const FPS = 30;
const SLOW = 0.1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });
mkdirSync(FRAMES, { recursive: true });

const browser = await puppeteer.launch({
  args: ["--hide-scrollbars"],
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage();
await page.setViewport({ deviceScaleFactor: 1.5, height: 720, width: 1280 });
// No "lock the app" offer in the middle of a take.
await page.evaluateOnNewDocument(() => window.sessionStorage.setItem("hostelpalika:pin-offer-shown", "1"));
page.on("pageerror", (error) => console.log("pageerror", error.message.slice(0, 200)));
await browser.setCookie({ domain: "localhost", name: "hostelpalika_access_token", path: "/", value: TOKEN });
const cdp = await page.createCDPSession();
await cdp.send("Animation.enable");

let n = 0;
const cues = { clicks: [], labels: [] };
const write = (jpg) => writeFileSync(`${FRAMES}/f${String(n++).padStart(5, "0")}.jpg`, jpg);
const shot = () => page.screenshot({ quality: 93, type: "jpeg" });
const settle = async () => {
  await page.waitForNetworkIdle({ idleTime: 900, timeout: 90_000 }).catch(() => {});
  // Not part of the story: the dev server's badge and the demo hostel's setup reminders.
  await page.addStyleTag({ content: "nextjs-portal,.sticky.-top-4{display:none!important}" });
  await sleep(900);
};
const hold = async (seconds) => {
  const jpg = await shot();
  for (let i = 0; i < Math.round(seconds * FPS); i += 1) write(jpg);
};
async function point(selector) {
  const el = await page.waitForSelector(selector, { timeout: 90_000, visible: true });
  const box = await el.boundingBox();
  return { el, x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function click(selector, { label, animate = 0 } = {}) {
  const { el, x, y } = await point(selector);
  cues.clicks.push({ t: n / FPS, x, y });
  if (!animate) {
    await el.click();
    await page.mouse.move(640, 710);
    await settle();
    return;
  }
  await cdp.send("Animation.setPlaybackRate", { playbackRate: SLOW });
  await el.click();
  const start = Date.now();
  if (label) cues.labels.push({ t: n / FPS, text: label });
  const taken = [];
  let at = 0;
  while (at < animate) {
    at = ((Date.now() - start) / 1000) * SLOW;
    taken.push({ at, jpg: await shot() });
  }
  for (let i = 0; i < Math.round(animate * FPS); i += 1) {
    write((taken.find((f) => f.at >= i / FPS) ?? taken.at(-1)).jpg);
  }
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await page.mouse.move(640, 710);
  await settle();
}

const PAGES = 'nav[aria-label="Pages"] a';
const go = async (path) => {
  await page.goto(`${BASE}/${SLUG}/admin/${path}`, { timeout: 180_000, waitUntil: "domcontentloaded" });
  await settle();
};
// Warm every page the film visits, so a dev server's compile is not on camera.
await go("dashboard");
await go("settings");
console.log("at", page.url());
if (process.env.DRY) {
  await page.screenshot({ path: `${FRAMES}/dry.png` });
  await browser.close();
  process.exit(0);
}
await sleep(2500);

cues.labels.push({ t: 0, text: "Open" });
await hold(1.1);
await click('[data-section="appearance"]');
await hold(1.1);
await click('[aria-label="Compact sidebar"]', { animate: 1.8, label: "Compact" });
await hold(1.5);
await click('[aria-label="Open sidebar"]', { animate: 2.4, label: "Open" });
await hold(1.1);
await click(`${PAGES}[href$="/admin/dashboard"]`);
await hold(1.7);

await browser.close();
execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", `${FRAMES}/f%05d.jpg`, "-c:v", "libx264", "-crf", "17", "-g", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", `${OUT}clip.mp4`]);
writeFileSync(`${OUT}cues.js`, `window.CUES=${JSON.stringify({ ...cues, duration: n / FPS })};\n`);
console.log("frames", n, "seconds", (n / FPS).toFixed(2));
