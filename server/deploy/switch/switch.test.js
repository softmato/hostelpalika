// node --test server/deploy/switch/switch.test.js
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { check, pass } from "./switch.js";

let up, sent, routeList, env;
const mails = () => sent.filter((call) => call.url.includes("resend")).map((call) => JSON.parse(call.body).subject);
const noPause = async () => {};

beforeEach(() => {
  const store = new Map();
  up = { api: true, site: true, standby: true };
  sent = [];
  routeList = [{ id: "other", pattern: "hostelpalika.com/keep" }];
  env = {
    ALERT_FROM: "a@x", ALERT_TO: "b@x", API_CHECK: "https://api.test/h", MAIN_SITE: "https://hostelpalika.com", SECOND_SITE: "https://hostelpalika.softmato.com",
    RESEND_API_KEY: "k", ROUTES: "hostelpalika.com/*,www.hostelpalika.com/*", ROUTES_TOKEN: "t",
    SITE_CHECK: "https://next.test/h", STANDBY_KEY: "s3", STANDBY_URL: "https://standby.test", SWITCH: "on", ZONE_ID: "z",
    STATE: { delete: async (k) => void store.delete(k), get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    sent.push({ body: init.body, headers: new Headers(init.headers), method, url });
    if (url.includes("api.cloudflare.com")) {
      if (method === "POST") routeList.push({ id: String(routeList.length), ...JSON.parse(init.body) });
      if (method === "DELETE") routeList = routeList.filter((route) => !url.endsWith(`/${route.id}`));
      return Response.json({ result: routeList, success: true });
    }
    if (url.includes("resend")) return Response.json({});
    const which = url.includes("next.test") ? "site" : url.includes("api.test") ? "api" : "standby";
    if (!up[which]) throw new Error("unreachable");
    if (url.endsWith("/resident")) return new Response(null, { headers: { location: "https://standby.test/login?next=%2Fresident" }, status: 307 });
    if (url.endsWith("/login")) return new Response("ok", { headers: { "set-cookie": "a=1; Domain=.hostelpalika.com; Path=/" } });
    return Response.json({ success: true });
  };
});

test("healthy: nothing moves, nobody is told", async () => {
  await check(env, noPause);
  assert.equal(routeList.length, 1);
  assert.deepEqual(mails(), []);
});

test("one failed check is a blip", async () => {
  up.site = false;
  await check(env, async () => { up.site = true; });
  assert.equal(routeList.length, 1);
});

test("down: over to the standby once, then back, and only our routes go", async () => {
  up.site = up.api = false;
  await check(env, noPause);
  await check(env, noPause);
  assert.deepEqual(routeList.map((route) => route.pattern), ["hostelpalika.com/keep", "hostelpalika.com/*", "www.hostelpalika.com/*"]);
  assert.equal(mails().length, 1);

  up.site = up.api = true;
  await check(env, async () => { up.site = false; }); // up, then down again: stay
  assert.equal(routeList.length, 3);
  up.site = true;
  await check(env, noPause);
  assert.deepEqual(routeList.map((route) => route.pattern), ["hostelpalika.com/keep"]);
  assert.equal(mails().length, 2);
});

test("clients' own names: the rest of ours is out of the way first in, last out", async () => {
  env.ROUTES = "!next.hostelpalika.com/*, hostelpalika.com/*, */*";
  up.site = false;
  await check(env, noPause);
  assert.deepEqual(routeList.slice(1).map(({ pattern, script }) => [pattern, script]), [
    ["next.hostelpalika.com/*", undefined], ["hostelpalika.com/*", "hostelpalika-switch"], ["*/*", "hostelpalika-switch"],
  ]);
  const gone = routeList.slice(1).map((route) => `/${route.id}`).reverse();
  up.site = true;
  await check(env, noPause);
  assert.deepEqual(sent.filter((call) => call.method === "DELETE").map((call) => call.url.slice(call.url.lastIndexOf("/"))), gone);
  assert.equal(routeList.length, 1);
});

test("a dead standby, or the switch off, never moves visitors and tells once", async () => {
  up.site = up.standby = false;
  await check(env, noPause);
  await check(env, noPause);
  up.standby = true;
  env.SWITCH = "off";
  await check(env, noPause);
  assert.equal(routeList.length, 1);
  assert.equal(mails().length, 1);
});

test("only Go down: told once, not moved", async () => {
  up.api = false;
  await check(env, noPause);
  await check(env, noPause);
  assert.equal(routeList.length, 1);
  assert.deepEqual(mails(), ["HostelPalika: the Go API is down"]);
});

test("second address leads home when healthy, and signs in on its own name when not", async () => {
  const ask = () => pass(new Request("https://hostelpalika.softmato.com/login"), env);
  assert.equal((await ask()).headers.get("location"), "https://hostelpalika.com/login");
  await env.STATE.put("site", "standby");
  assert.equal((await ask()).headers.get("set-cookie"), "a=1; Path=/");
});

test("a redirect keeps the visitor on our name, not Vercel's", async () => {
  await env.STATE.put("site", "standby");
  const answer = await pass(new Request("https://hostelpalika.com/resident"), env);
  assert.equal(answer.headers.get("location"), "https://hostelpalika.com/login?next=%2Fresident");
});

test("a client's own address is named to the standby, and only by us", async () => {
  await env.STATE.put("site", "standby");
  const ask = async (address) => {
    await pass(new Request(address, { headers: { "x-brand-host": "portal.forged.test" } }), env);
    return sent.at(-1).headers.get("x-brand-host");
  };
  assert.equal(await ask("https://portal.wowresidency.com/login"), "portal.wowresidency.com");
  assert.equal(await ask("https://hostelpalika.com/login"), null);
});

test("a write reaches the standby once, with the visitor's address and our key", async () => {
  await env.STATE.put("site", "standby");
  up.standby = false;
  const request = new Request("https://hostelpalika.com/api/v1/x", { body: "{}", duplex: "half", headers: { "cf-connecting-ip": "9.9.9.9", "x-visitor-ip": "1.1.1.1" }, method: "POST" });
  await assert.rejects(pass(request, env));
  const calls = sent.filter((call) => call.method === "POST");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get("x-visitor-ip"), "9.9.9.9");
  // Vercel counts requests per visitor by this one; without it everyone is one address and gets challenged.
  assert.equal(calls[0].headers.get("cf-connecting-ip"), "9.9.9.9");
  assert.equal(calls[0].headers.get("x-standby-key"), "s3");
});
