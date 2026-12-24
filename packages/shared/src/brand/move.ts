/**
 * The trip between our address and a client's own, as a browser makes it (docs/NATIVE_BRANDING.md
 * G). The page they are going to keeps a secret and sends its hash; the one they are on
 * answers with a code; only the browser with the secret can spend it:
 *
 *   there/arrive  →  here/leave?challenge=…  →  there/arrive#move=<code>
 *
 * `?app=1` carries the phone web app's session (`/app`, kept in the browser's storage) in
 * place of the website's cookies. Google sign-in at a client's address ends the same way,
 * because Google answers only on ours. No imports: both bundlers read it.
 */
const KEY = "move";
/** This tab was sent by our own offer, so the way out need not ask again. */
const ASKED = "move-asked";
/** Where the phone web app keeps its session (`apps/mobile/web/session.ts`). */
export const APP_SESSION_KEY = "hostelpalika_session";

type Pending = { next: string | null; secret: string };

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A page of this site, or null: never a way to somewhere else. */
export function localPath(next: string | null | undefined) {
  if (!next?.startsWith("/")) return null;

  try {
    const url = new URL(next, "https://here.invalid");

    return url.origin === "https://here.invalid" ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/** Keeps a new secret here and answers with its hash, the challenge. */
export async function startMove(next: string | null = null) {
  const secret = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  localStorage.setItem(KEY, JSON.stringify({ next: localPath(next), secret } satisfies Pending));

  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
}

/** The secret kept by {@link startMove}, good once. */
export function takeMove(): Pending | null {
  const kept = localStorage.getItem(KEY);
  localStorage.removeItem(KEY);

  try {
    const { next, secret } = JSON.parse(kept ?? "null") as Pending;

    return typeof secret === "string" ? { next: localPath(next), secret } : null;
  } catch {
    return null;
  }
}

/** A host as an address: https, except between two names of one developer's machine. It may come from a link. */
export function addressOf(host: string) {
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host)) throw new Error("This link does not work.");

  return `${location.protocol}//${host}${location.port ? `:${location.port}` : ""}`;
}

/** From our site to their own hostel's address, still signed in: a person pressed Open. */
export function openTheirs(host: string, { app = false, next = null }: { app?: boolean; next?: string | null } = {}) {
  sessionStorage.setItem(ASKED, host);
  const query = new URLSearchParams({ ...(app ? { app: "1" } : {}), ...(next ? { next } : {}) }).toString();
  location.assign(`${addressOf(host)}/arrive${query ? `?${query}` : ""}`);
}

/** Did they press Open for this address, in this tab? Good once. */
export function pressedOpen(host: string) {
  const asked = sessionStorage.getItem(ASKED) === host;
  sessionStorage.removeItem(ASKED);

  return asked;
}

/**
 * Google sign-in from a client's address: Google sends its answer to `/app` on ours, the one
 * address registered with it, and `/leave` there makes a code of it (`apps/mobile/public/index.html`
 * leads it on). The nonce is the challenge, so the answer is good for this browser only.
 */
export async function leaveForGoogleFromClient(clientId: string, ours: string, { app = false, next = null }: { app?: boolean; next?: string | null } = {}) {
  location.assign(
    `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: clientId,
      nonce: await startMove(next),
      prompt: "select_account",
      redirect_uri: `${ours}/app`,
      response_type: "id_token",
      scope: "openid email profile",
      state: `move:${app ? "app" : "site"}:${location.hostname}`,
    })}`,
  );
}

/** What {@link leaveForGoogleFromClient} asked Google to bring back, or null: an ordinary sign-in. */
export function googleTrip(state: string | null) {
  const [, kind, host] = /^move:(app|site):([a-z0-9.-]+)$/i.exec(state ?? "") ?? [];

  return host ? { app: kind === "app", host: host.toLowerCase() } : null;
}
