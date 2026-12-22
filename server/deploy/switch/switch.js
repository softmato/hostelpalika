/**
 * Sends visitors to the standby (the site on Vercel) while the VPS is down, and back again.
 *
 * Every minute `scheduled` asks the site on the VPS for its health. Two failures in a
 * row, and a standby that answers: it adds routes that put this Worker in front of
 * hostelpalika.com, and `fetch` passes each request to the standby. Several healthy
 * checks in a row: it removes them. On a normal day no visitor passes through here.
 *
 * Requests are passed on once and never retried: a write is sent to one server only.
 * If only Go is down the site stays put, because browsers and the app already move to
 * the site's own TS API by themselves (packages/shared/src/constants/api-failover.ts).
 */
const GAP_MS = 15_000;
const DOWN_AFTER = 2;
const UP_AFTER = 3;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function healthy(url, headers = {}, ms = 8_000) {
  try {
    const res = await fetch(url, { cache: "no-store", headers, redirect: "manual", signal: AbortSignal.timeout(ms) });
    return res.ok && (await res.json()).success !== false;
  } catch {
    return false;
  }
}

/** True once `want` was seen `times` checks in a row; false at the first other answer. */
export async function steady(check, want, times, pause = () => wait(GAP_MS)) {
  for (let i = 0; i < times; i++) {
    if (i) await pause();
    if ((await check()) !== want) return false;
  }
  return true;
}

async function routes(env, method = "GET", path = "", body) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.ZONE_ID}/workers/routes${path}`, {
    body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${env.ROUTES_TOKEN}`, "content-type": "application/json" },
    method,
  });
  const json = await res.json();
  if (!json.success) throw new Error(`routes ${method} ${res.status}: ${JSON.stringify(json.errors)}`);
  return json.result;
}

async function setRoutes(env, on) {
  const wanted = env.ROUTES.split(",").map((pattern) => pattern.trim());
  const existing = (await routes(env)).filter((route) => wanted.includes(route.pattern));
  if (on) {
    const missing = wanted.filter((pattern) => !existing.some((route) => route.pattern === pattern));
    for (const pattern of missing) await routes(env, "POST", "", { pattern, script: "hostelpalika-switch" });
  } else {
    for (const route of existing) await routes(env, "DELETE", `/${route.id}`);
  }
}

async function tell(env, subject, text) {
  console.log(subject);
  if (!env.RESEND_API_KEY || !env.ALERT_TO) return;
  const res = await fetch("https://api.resend.com/emails", {
    body: JSON.stringify({ from: env.ALERT_FROM, subject, text, to: env.ALERT_TO.split(",") }),
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    method: "POST",
  }).catch((error) => ({ ok: false, status: String(error) }));
  if (!res.ok) console.error(`alert not sent: ${res.status}`);
}

export async function check(env, pause) {
  const site = () => healthy(env.SITE_CHECK);
  const state = (await env.STATE.get("site")) ?? "vps";

  if (state === "vps") {
    if (await steady(site, false, DOWN_AFTER, pause)) {
      // No standby: leave visitors where they are; the VPS may come back first.
      const ready = await healthy(`${env.STANDBY_URL}/api/v1/health`, {}, 30_000);
      if (ready && env.SWITCH === "on") {
        await setRoutes(env, true);
        await env.STATE.put("site", "standby");
        await env.STATE.delete("alerted");
        await tell(env, "HostelPalika: the VPS is down, the standby has taken over", `${env.MAIN_SITE} now opens from the standby. It goes back by itself when the VPS is healthy. Scheduled jobs wait until then.`);
      } else if ((await env.STATE.get("alerted")) !== "site") {
        await env.STATE.put("alerted", "site");
        await tell(env, "HostelPalika: the site on the VPS is down", ready ? "The switch is off, so nothing was moved." : "The standby does not answer either, so nothing was moved.");
      }
      return;
    }
  } else if (await steady(site, true, UP_AFTER, pause)) {
    await setRoutes(env, false);
    await env.STATE.put("site", "vps");
    await tell(env, "HostelPalika: back on the VPS", "The VPS is healthy again and the standby is out of the way.");
    return;
  } else {
    return;
  }

  const alerted = await env.STATE.get("alerted");
  if (!(await healthy(env.API_CHECK))) {
    // Asked again with the pause between: one lost connection is not an outage (false alarm, 2026-12-22).
    if (!alerted && (await steady(() => healthy(env.API_CHECK), false, DOWN_AFTER, pause))) {
      await env.STATE.put("alerted", "api");
      await tell(env, "HostelPalika: the Go API is down", "The site is up and its own API copy is answering for Go.");
    }
  } else if (alerted) {
    await env.STATE.delete("alerted");
    await tell(env, "HostelPalika: healthy again", "The site and the API on the VPS both answer.");
  }
}

export async function pass(request, env) {
  const url = new URL(request.url);
  const main = new URL(env.MAIN_SITE).hostname;
  const second = url.hostname !== main && url.hostname !== `www.${main}`;

  // Our second address: on a normal day it only leads to the first one.
  if (second && ((await env.STATE.get("site")) ?? "vps") === "vps") {
    return Response.redirect(`${env.MAIN_SITE}${url.pathname}${url.search}`, 302);
  }
  if (url.hostname === `www.${main}`) {
    return Response.redirect(`${env.MAIN_SITE}${url.pathname}${url.search}`, 308);
  }

  const headers = new Headers(request.headers);
  headers.set("x-standby-key", env.STANDBY_KEY);
  headers.set("x-visitor-ip", request.headers.get("cf-connecting-ip") ?? "");

  const answer = await fetch(`${env.STANDBY_URL}${url.pathname}${url.search}`, {
    body: request.body,
    headers,
    method: request.method,
    redirect: "manual",
  });
  const response = new Response(answer.body, answer);
  response.headers.set("x-served-by", "standby");
  // Vercel knows the site by its own name there; the visitor stays on ours.
  const location = response.headers.get("location");
  if (location?.startsWith(env.STANDBY_URL)) {
    response.headers.set("location", url.origin + location.slice(env.STANDBY_URL.length));
  }

  if (second) {
    response.headers.set("x-robots-tag", "noindex");
    // Session cookies name .hostelpalika.com, which a browser refuses from here.
    const cookies = response.headers.getSetCookie();
    response.headers.delete("set-cookie");
    for (const cookie of cookies) response.headers.append("set-cookie", cookie.replace(/;\s*domain=[^;]*/i, ""));
  }
  return response;
}

export default {
  fetch: pass,
  scheduled: (_event, env) => check(env),
};
