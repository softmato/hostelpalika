import { lookup, type LookupAddress, type LookupOptions } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";

/**
 * Fetching a URL a user typed, without letting them point the server at its
 * own network (SSRF). Every hop is checked: http(s) only, and the address the
 * socket actually connects to must be public — the check sits in the socket's
 * DNS lookup, so a name that resolves somewhere else on a second look gains
 * nothing. Go twin: `platform/safefetch`.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(net, prefix, "ipv6");

export function publicAddress(address: string) {
  const family = isIP(address);
  // IPv4-mapped (::ffff:a.b.c.d) is refused outright: a ::ffff:0:0/96 rule in BlockList would match every IPv4 address.
  if (family === 6 && /^::ffff:/i.test(address)) return false;

  return family !== 0 && !blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function guardedLookup(host: string, options: LookupOptions, callback: LookupCallback) {
  lookup(host, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    if (!addresses.length || addresses.some((a) => !publicAddress(a.address))) {
      return callback(Object.assign(new Error("BLOCKED_ADDRESS"), { code: "BLOCKED_ADDRESS" }), "");
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function getOnce(url: URL, deadline: number, maxBytes: number) {
  return new Promise<{ body: string; location?: string }>((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).get(
      url,
      {
        headers: { accept: "text/html,*/*;q=0.5", "user-agent": "HostelPalikaLinkCheck/1.0 (+https://hostelpalika.com)" },
        lookup: guardedLookup as never,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ body: "", location: res.headers.location });
        }
        if (status >= 400) {
          res.resume();
          return reject(new Error(`HTTP_${status}`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // Past the cap, judge on what arrived: the link is near the top or the foot of a small page.
          if (size >= maxBytes) req.destroy();
        });
        res.on("close", () => resolve({ body: Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8") }));
        res.on("error", reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error("TIMEOUT")), Math.max(0, deadline - Date.now()));
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
  });
}

/** The page's HTML as text. Throws on a blocked address, a bad scheme, an HTTP error, a timeout or a redirect loop. */
export async function fetchPublicPage(raw: string, { maxBytes = 1_000_000, maxRedirects = 3, timeoutMs = 8_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let url = new URL(raw);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("BAD_SCHEME");
    // A literal IP skips the lookup, so it is checked here.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !publicAddress(host)) throw new Error("BLOCKED_ADDRESS");

    const { body, location } = await getOnce(url, deadline, maxBytes);
    if (location === undefined) return body;
    url = new URL(location, url);
  }

  throw new Error("TOO_MANY_REDIRECTS");
}
