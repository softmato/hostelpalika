/**
 * Keeps the installed web app (Android, iOS, desktop) on the newest build, with
 * no reinstall.
 *
 * `sw.js` already serves the shell page network-first, so a cold open is fresh.
 * This covers the app that never cold-opens: a home-screen app left in memory
 * for days. On each return to the foreground, and every 30 minutes while open,
 * it fetches `/app` uncached and checks that it still names the running
 * bundles. A newer build is swapped in out of sight: on the next hide, or right
 * away when the app comes back after a long absence. Never while a form guards
 * unsaved work (`unload-guard.ts`), and offline it simply waits.
 */
import { hasUnsavedWork } from "./unload-guard";

const CHECK_EVERY_MS = 30 * 60 * 1000;
/** Back after this long, the swap looks like an ordinary re-open. */
const AWAY_MS = 5 * 60 * 1000;

/** Every hashed bundle the running page loaded; a build changes at least one. */
const running = Array.from(document.querySelectorAll<HTMLScriptElement>('script[src*="/_expo/static/js/"]'), (script) => script.getAttribute("src") ?? "");

let newer = false;
let checkedAt = 0;
let hiddenAt = 0;

async function check() {
  if (running.length === 0 || newer || Date.now() - checkedAt < 60_000) return;
  checkedAt = Date.now();
  try {
    const html = await (await fetch("/app", { cache: "no-store" })).text();
    newer = html.includes("/_expo/static/js/") && running.some((src) => !html.includes(src));
  } catch {
    // Offline: the next return to the foreground tries again.
  }
  void navigator.serviceWorker?.getRegistration("/app").then((registration) => registration?.update()).catch(() => undefined);
}

function swap() {
  if (newer && !hasUnsavedWork()) window.location.reload();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt = Date.now();
    swap();
    return;
  }
  const away = hiddenAt > 0 && Date.now() - hiddenAt > AWAY_MS;
  void check().then(() => away && swap());
});
setInterval(() => void check().then(() => document.hidden && swap()), CHECK_EVERY_MS);
