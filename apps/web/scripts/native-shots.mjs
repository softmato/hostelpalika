// The pictures on /native-branding: our real portal and app, in any colour.
//
// Each screen is photographed twice, with the brand colour black and then grey. The
// difference says how much of the colour is in every pixel, so one see-through WebP over
// `background: <their colour>` is the screen exactly as it looks in that colour. The hostel's
// name and logo are left out, and where they were is written down, so the page puts the
// visitor's own there. A receipt, a statement and a report are the PDFs the API gives, drawn by
// pdf.js. Take them again after a portal screen or a document changes:
//
//   go run ./cmd/dev showcase                       (in server/: the made-up hostel, local only)
//   the site on :3101 and the API on :8091 against that database, a phone app build in public/app
//   node apps/web/scripts/native-shots.mjs [shot…]    (for the PDFs alone, only the API is needed)
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(WEB, "public", "native"), LIST = join(WEB, "src", "app", "_components", "native-shots.json");
const NAME = "Himal Residency", SAVED = "#7a1f2b", PASSWORD = "Showcase-pass-1";
const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

const laptop = { w: 1280, h: 800, dpr: 1.5, widths: [800, 1600] }, phone = { app: true, dpr: 2, h: 844, w: 390, widths: [390, 780] };
/** The first page of a PDF: `doc` finds its address. */
const paper = (who, doc) => ({ doc, dpr: 2, h: 842, w: 595, who, widths: [600, 1200] });
const SHOTS = {
  "admin-people": { ...laptop, path: "/hostel-admin/residents", who: "owner" },
  "admin-laptop": { ...laptop, path: "/hostel-admin/payments", who: "owner" },
  "admin-phone": { ...phone, path: "/app/", who: "owner" },
  "login-laptop": { ...laptop, path: "/login" },
  "login-phone": { ...phone, path: "/app/login" },
  "mail": { dpr: 2, h: 560, path: "/showcase-mail.html", w: 600, widths: [600, 1200] },
  "bill": { ...phone, path: "/app/", tap: ["Payments", "Payments", "Monthly rent"], who: "resident" },
  "notices": { ...phone, path: "/app/", tap: ["Notifications"], who: "resident" },
  "receipt": paper("resident", `get("/api/v1/resident/finance/invoices").then((data) => "/api/v1/resident/finance/receipts/" + data.invoices.flatMap((bill) => bill.receipts)[0].id + "/pdf")`),
  "report": paper("owner", `"/api/v1/hostel-admin/reports/performance/pdf"`),
  "statement": paper("resident", `"/api/v1/resident/finance/statement/pdf"`),
  "resident-laptop": { ...laptop, path: "/resident/dashboard", who: "resident" },
  "resident-phone": { ...phone, path: "/app/", who: "resident" },
  "warden-laptop": { ...laptop, path: "/hostel-admin/night-status", who: "warden" },
  "warden-phone": { ...phone, path: "/app/", who: "warden" },
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** One port for each colour, so the two photographs are taken side by side. */
const COLOURS = { "#000000": 3210, "#808080": 3211 };
const hostOf = (colour) => `showcase.localhost:${COLOURS[colour]}`;

/** Stands where Caddy does: /api to Go, the rest to the site, with the client's address said. The brand's colour is swapped on its way. */
const fronts = Object.entries(COLOURS).map(([colour, port]) =>
  http
  .createServer((request, response) => {
    if (request.url === "/showcase-mail.html") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return response.end(readFileSync(join(tmpdir(), "showcase-mail.html"), "utf8").replaceAll("#0a8a4b", colour).replaceAll("https://portal.example.com", "https://showcase.localhost"));
    }
    if (request.url === "/showcase-paper.html") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return response.end("<!doctype html><body style='margin:0'>");
    }
    if (request.url === "/showcase-pdfjs.mjs") {
      response.writeHead(200, { "Content-Type": "text/javascript" });
      return response.end(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs"))));
    }
    if (request.url.startsWith("/showcase-")) {
      response.writeHead(200, { "Content-Type": "image/svg+xml" });
      return response.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');
    }
    const headers = { ...request.headers, "accept-encoding": "identity", "x-brand-host": "showcase.localhost", "x-forwarded-host": request.headers.host, "x-forwarded-proto": "http" };
    const up = http.request({ headers, host: "127.0.0.1", method: request.method, path: request.url, port: request.url.startsWith("/api/") ? 8091 : 3101 }, (answer) => {
      if (!/json|text\/html/.test(answer.headers["content-type"] ?? "")) return void (response.writeHead(answer.statusCode, answer.headers), answer.pipe(response));
      const parts = [];
      answer.on("data", (part) => parts.push(part)).on("end", () => {
        let text = Buffer.concat(parts).toString("utf8");
        if (request.url.startsWith("/api/v1/hostel-admin/kyc")) text = text.replaceAll('"done":false', '"done":true'); // a hostel that finished setting up
        const body = Buffer.from(text.replaceAll(SAVED, colour).replaceAll("showcase.localhost:3200", hostOf(colour)));
        const { "content-length": _, "transfer-encoding": __, ...rest } = answer.headers;
        response.writeHead(answer.statusCode, { ...rest, "content-length": body.length });
        response.end(body);
      });
    });
    up.on("error", () => response.writeHead(502).end());
    request.pipe(up);
  })
  // The dev server's page wakes up only once its own socket answers.
  .on("upgrade", (request, socket, head) => {
    const up = net.connect(3101, "127.0.0.1", () => {
      up.write(`${request.method} ${request.url} HTTP/1.1\r\n${Object.entries(request.headers).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  })
  .listen(port),
);

const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9355", "--disable-lcd-text", "--hide-scrollbars", `--user-data-dir=${mkdtempSync(join(tmpdir(), "native-shots-"))}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
let info;
for (let i = 0; i < 60 && !info; i += 1) {
  await sleep(250);
  info = await fetch("http://127.0.0.1:9355/json/version").then((answer) => answer.json()).catch(() => null);
}
const socket = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((done) => (socket.onopen = done));
let calls = 0;
const waiting = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  waiting.get(message.id)?.(message);
  waiting.delete(message.id);
};
const cdp = (method, params = {}, sessionId) =>
  new Promise((done) => {
    waiting.set((calls += 1), done);
    socket.send(JSON.stringify({ id: calls, method, params, sessionId }));
  });

/** Reminders a hostel closes, and the sheets a first visit opens. */
const SHUT = `(() => { const b=[...document.querySelectorAll('[role=button],button')].find(e=>/^(Not now|Later|Maybe later|Remind me later|Do it later|Skip)$/.test(e.innerText?.trim())&&e.checkVisibility()); b?.click(); return !!b })()`;
/** Every place the name and the logo are, hidden and written down. */
const SPOTS = `(() => {
  const spots = [], round = (n) => Math.round(n * 100) / 100;
  const inside = (r) => r.width > 0 && r.height > 0 && r.top < innerHeight && r.left < innerWidth && r.bottom > 0;
  // Not the one a photo or a card is drawn over.
  const seen = (r, box) => inside(r) && ((top) => !top || top.contains(box) || box.contains(top))(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  // A name in two colours is two pieces of text: one spot, its last word in the brand's.
  for (const box of [...document.body.querySelectorAll("*")].filter((e) => e.childElementCount && e.childElementCount < 3 && e.textContent.trim() === ${JSON.stringify(NAME)} && !e.querySelector("div,p,svg") && [...e.childNodes].filter((n) => n.textContent.trim()).length > 1 && e.checkVisibility())) {
    const range = document.createRange(); range.selectNodeContents(box);
    const at = range.getBoundingClientRect(), style = getComputedStyle(box), edge = box.parentElement.getBoundingClientRect();
    if (!seen(at, box)) continue;
    const middle = Math.abs((at.left + at.right) / 2 - (edge.left + edge.right) / 2) < 3;
    spots.push({ kind: "name", center: middle, color: style.color, font: style.fontFamily.includes("oppins") ? "heading" : "body", h: round(at.height), room: round(middle ? edge.width : Math.max(edge.right, at.right) - at.left), size: parseFloat(style.fontSize), tail: true, text: ${JSON.stringify(NAME)}, weight: Number(style.fontWeight), x: round(middle ? edge.left : at.left), y: round(at.top) });
    for (const e of [box, ...box.querySelectorAll("*")]) e.style.setProperty("color", "transparent", "important");
  }
  for (let node; (node = walk.nextNode()); ) {
    if (!(node.data.includes(${JSON.stringify(NAME)}) || node.data.includes("showcase.localhost")) || /^(SCRIPT|STYLE)$/.test(node.parentElement.tagName) || !node.parentElement.checkVisibility({ checkOpacity: true })) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const at = range.getBoundingClientRect(), box = node.parentElement, style = getComputedStyle(box);
    if (!seen(at, box)) continue;
    let room = box; while (room.parentElement && getComputedStyle(room).display === "inline") room = room.parentElement;
    const centred = style.textAlign === "center", edge = room.getBoundingClientRect();
    spots.push({ kind: "name", center: centred, color: style.color, font: style.fontFamily.includes("oppins") ? "heading" : "body", h: round(at.height), room: round(centred ? edge.width : Math.max(edge.right, at.right) - at.left), size: parseFloat(style.fontSize), text: node.data.trim(), weight: Number(style.fontWeight), x: round(centred ? edge.left : at.left), y: round(at.top) });
    box.style.setProperty("color", "transparent", "important");
  }
  for (const image of document.querySelectorAll("img[src*=showcase-logo], [style*=showcase-logo]")) {
    const at = image.getBoundingClientRect();
    if (inside(at) && image.checkVisibility({ checkOpacity: true })) spots.push({ kind: "logo", h: round(at.height), radius: getComputedStyle(image).borderRadius, w: round(at.width), x: round(at.left), y: round(at.top) });
    image.style.visibility = "hidden";
  }
  return JSON.stringify(spots);
})()`;

/** `hostelTheme(colour).light`, as numbers. */
const shades = (colour) => {
  const shade = (share, white) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) * share + 255 * white);

  return { accent: shade(1, 0), deep: shade(0.77, 0), soft: shade(0.1, 0.9) };
};
const hexOf = (rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

/** Draws page one with the brand's colours swapped, then takes out the hostel's name and its initials and says where they were. */
const draw = (doc, colour, dpr) => {
  const from = shades(SAVED), to = shades(colour), swap = Object.fromEntries(Object.keys(from).map((key) => [hexOf(from[key]), hexOf(to[key])]));

  return `(async () => {
  const get = (path) => fetch(path).then((answer) => answer.json()).then((answer) => answer.data);
  const pdfjs = await import("/showcase-pdfjs.mjs"), swap = ${JSON.stringify(swap)}, names = ${JSON.stringify({ [hexOf(to.accent)]: "accent", [hexOf(to.deep)]: "deep" })};
  for (const name of ["fillStyle", "strokeStyle"]) {
    const was = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, name);
    Object.defineProperty(CanvasRenderingContext2D.prototype, name, { ...was, set(value) { was.set.call(this, swap[value] ?? value); } });
  }
  const page = await (await pdfjs.getDocument({ data: await (await fetch(await ${doc})).arrayBuffer() }).promise).getPage(1);
  const view = page.getViewport({ scale: ${dpr} }), canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true });
  Object.assign(canvas, { height: view.height, width: view.width });
  canvas.style.cssText = "display:block;width:" + view.width / ${dpr} + "px";
  document.body.append(canvas);
  await page.render({ canvasContext: pen, viewport: view }).promise;
  const W = view.width / ${dpr}, H = view.height / ${dpr}, round = (n) => Math.round(n * 100) / 100;
  const pixel = (x, y) => [...pen.getImageData(Math.round(x * ${dpr}), Math.round(y * ${dpr}), 1, 1).data].slice(0, 3);
  const hex = (rgb) => "#" + rgb.map((value) => value.toString(16).padStart(2, "0")).join("");
  const words = (await page.getTextContent()).items.filter((one) => one.str.trim()).map((one) => ({ size: Math.hypot(one.transform[2], one.transform[3]), text: one.str, wide: one.width, x: one.transform[4], y: H - one.transform[5] }));
  const cover = (x, y, w, h) => { pen.fillStyle = hex(pixel(x - 2, y - 2)); pen.fillRect(x * ${dpr}, y * ${dpr}, w * ${dpr}, h * ${dpr}); };
  const spots = [];
  for (const word of words) {
    if (word.text === "HR") {
      const side = word.size / 0.38, x = word.x + word.wide / 2 - side / 2, y = word.y - word.size * 0.36 - side / 2;
      cover(x - 1, y - 1, side + 2, side + 2);
      spots.push({ kind: "logo", h: round(side), radius: "20%", w: round(side), x: round(x), y: round(y) });
    } else if (word.text.includes(${JSON.stringify(NAME)}) || word.text.includes("showcase.localhost")) {
      const back = pixel(word.x - 2, word.y), far = (rgb) => rgb.reduce((sum, value, at) => sum + Math.abs(value - back[at]), 0);
      let ink = back;
      for (let x = word.x; x < word.x + word.wide; x += 0.5) for (let y = word.y - word.size * 0.7; y < word.y; y += 0.5) if (far(pixel(x, y)) > far(ink)) ink = pixel(x, y);
      const right = Math.min(W - 36, ...words.filter((one) => one.x > word.x + word.wide && Math.abs(one.y - word.y) < word.size).map((one) => one.x - 16));
      cover(word.x - 1, word.y - word.size, word.wide + 2, word.size * 1.35);
      // One that stands against the right edge grows to the left.
      const end = W - 36 - word.x - word.wide < 8, left = end ? word.x - 90 : word.x;
      spots.push({ kind: "name", center: false, color: names[hex(ink)] ?? hex(ink), ...(end && { end }), font: "body", h: round(word.size * 1.4), line: true, room: round(end ? word.x + word.wide - left : right - left), size: round(word.size), text: word.text.trim(), weight: word.size > 11 ? 800 : 500, x: round(left), y: round(word.y - word.size * 1.05) });
    }
  }
  return JSON.stringify({ h: Math.round(H), spots, w: Math.round(W) });
})()`;
};

/** The site painted its shades on the server; these are `hostelTheme(colour).light`. */
const paint = (colour) => {
  const shade = (share, white) => `rgb(${[1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) * share + 255 * white).join(" ")})`;
  const vars = { "--t": colour, "--t-bright": shade(0.8, 0.2), "--t-deep": shade(0.77, 0), "--t-soft": shade(0.1, 0.9) };

  return `document.querySelector("nextjs-portal")?.remove(); for (const [name, value] of Object.entries(${JSON.stringify(vars)})) document.documentElement.style.setProperty(name, value)`;
};

async function photograph(sessionId, browserContextId) {
  const { result: { data } } = await cdp("Page.captureScreenshot", { format: "png" }, sessionId);
  await cdp("Target.disposeBrowserContext", { browserContextId });
  return { image: await sharp(Buffer.from(data, "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true }) };
}

async function take(shot, colour) {
  const { result: { browserContextId } } = await cdp("Target.createBrowserContext");
  const { result: { targetId } } = await cdp("Target.createTarget", { browserContextId, url: "about:blank" });
  const { result: { sessionId } } = await cdp("Target.attachToTarget", { flatten: true, targetId });
  const js = async (expression) => (await cdp("Runtime.evaluate", { awaitPromise: true, expression, returnByValue: true }, sessionId)).result?.result?.value;
  const open = (path) => cdp("Page.navigate", { url: `http://${hostOf(colour)}${path}` }, sessionId);
  await cdp("Page.enable", {}, sessionId);
  await cdp("Emulation.setDeviceMetricsOverride", { deviceScaleFactor: shot.dpr, height: shot.h, mobile: Boolean(shot.app), width: shot.w }, sessionId);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] }, sessionId);
  if (shot.app) {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true }, sessionId);
    await cdp("Emulation.setSafeAreaInsetsOverride", { insets: { top: 34 } }, sessionId);
  }
  if (shot.who) {
    await open(shot.doc ? "/showcase-paper.html" : shot.app ? "/app/login" : "/login");
    await sleep(shot.doc ? 500 : 2500);
    await js(`(async () => { const answer = await (await fetch("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json"${shot.app ? ', "x-hostelhub-client": "mobile"' : ""} }, body: JSON.stringify({ identifier: "${shot.who}@showcase.test", password: "${PASSWORD}" }) })).json(); ${shot.app ? 'localStorage.setItem("hostelpalika_session", JSON.stringify({ accessToken: answer.data.accessToken, refreshToken: answer.data.refreshToken }));' : ""} })()`);
  }
  if (shot.doc) {
    const drawn = await js(draw(shot.doc, colour, shot.dpr));
    if (!drawn) throw new Error("The document did not draw. Is the API on :8091, and is there one for this person?");
    const { h, spots, w } = JSON.parse(drawn);
    await cdp("Emulation.setDeviceMetricsOverride", { deviceScaleFactor: shot.dpr, height: h, mobile: false, width: w }, sessionId);
    await sleep(300);
    return { ...(await photograph(sessionId, browserContextId)), size: { h, w }, spots };
  }
  await open(shot.path);
  await sleep(shot.app ? 5000 : 4000);
  // Ready when nothing covers it for a while: the opening curtain is gone and no sheet came up.
  for (let i = 0, calm = 0; i < 60 && calm < 4; i += 1) {
    const busy = (await js(SHUT)) || (await js(`document.body.innerText.trim().length < 40 || /Establishing secure|Compiling/i.test(document.body.innerText)`));
    calm = busy ? 0 : calm + 1;
    await sleep(700);
  }
  if (shot.app) await js(`document.querySelector('[aria-label="Show the amounts"]')?.click()`), await sleep(1600);
  for (const label of shot.tap ?? []) {
    await js(`[...document.querySelectorAll('[role=button],[role=tab],a,button')].filter((e) => e.checkVisibility() && (e.ariaLabel ?? e.innerText ?? "").trim().startsWith(${JSON.stringify(label)})).at(-1)?.click()`);
    await sleep(3000);
  }
  if (!shot.app) await js(paint(colour));
  const spots = JSON.parse(await js(SPOTS));
  await sleep(150);
  console.log("  ", colour, await js("location.pathname"), spots.length, "spots");
  return { ...(await photograph(sessionId, browserContextId)), spots };
}

const list = (() => { try { return JSON.parse(readFileSync(LIST, "utf8")); } catch { return {}; } })();
mkdirSync(OUT, { recursive: true });
const asked = process.argv.slice(2);
for (const id of asked.length ? asked : Object.keys(SHOTS)) {
  const shot = SHOTS[id];
  console.log(id);
  const [black, grey] = await Promise.all(Object.keys(COLOURS).map((colour) => take(shot, colour)));
  const { data: dark, info: { height, width } } = black.image, light = grey.image.data, out = Buffer.alloc(width * height * 4);
  for (let from = 0, to = 0; from < dark.length; from += 3, to += 4) {
    let share = (light[from] + light[from + 1] + light[from + 2] - dark[from] - dark[from + 1] - dark[from + 2]) / 384;
    share = share < 0.012 ? 0 : Math.min(share, 1);
    const solid = 1 - share;
    for (let at = 0; at < 3; at += 1) out[to + at] = solid < 0.004 ? 0 : Math.min(255, Math.round(dark[from + at] / solid));
    out[to + 3] = Math.round(solid * 255);
  }
  for (const size of shot.widths) await sharp(out, { raw: { channels: 4, height, width } }).resize(size).webp({ alphaQuality: 90, effort: 6, quality: 80 }).toFile(join(OUT, `${id}-${size}.webp`));
  // A name written in the brand's own colour differs between the two.
  const inked = (spot, other) => (spot.color && spot.color !== other ? { ...spot, color: other === "deep" ? "deep" : "accent" } : spot);
  const { h, w } = black.size ?? shot;
  list[id] = { h, spots: black.spots.map((spot, at) => inked(spot, grey.spots[at]?.color)), w, widths: shot.widths };
  writeFileSync(LIST, `${JSON.stringify(Object.fromEntries(Object.entries(list).sort()), null, 2)}\n`);
}
await cdp("Browser.close");
chrome.kill();
for (const front of fronts) front.close();
process.exit(0);
