/**
 * Google sign-in by going to Google's page and back, for browsers that have no
 * account chooser of their own (FedCM): every browser on an iPhone.
 *
 * Google's script falls back to a pop-up there. A Home Screen app cannot have
 * one: iOS opens it as a separate browser page with no line back to the app, so
 * the person signed in and the app never heard. This way the app itself goes to
 * Google and is opened again at `/app#id_token=…`, the same token for the same
 * client id, which `/auth/google` verifies unchanged.
 *
 * `https://hostelpalika.com/app` must stay under "Authorised redirect URIs" of
 * the **web** client in Google Cloud Console, or Google stops on
 * `redirect_uri_mismatch`.
 */
import { googleTrip } from "@hostel/brand/move";

const KEY = "hostelpalika_google";

type Pending = { next: string | null; nonce: string; state: string };

export type GoogleReturn =
  | { idToken: string; next: string | null; ok: true }
  /** `cancelled`: they backed out on Google's page, which is not an error. */
  | { cancelled: boolean; ok: false };

const random = () => crypto.getRandomValues(new Uint32Array(4)).join("");

/** The login screen's own rule for who may ask to be returned to. */
export function nextAfterLogin() {
  const next = new URLSearchParams(location.search).get("next");

  return next?.startsWith("/join/") || next === "/register-hostel" ? next : null;
}

export function leaveForGoogle(clientId: string) {
  const pending: Pending = {
    next: nextAfterLogin(),
    nonce: random(),
    state: random(),
  };

  localStorage.setItem(KEY, JSON.stringify(pending));
  location.assign(
    `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: clientId,
      nonce: pending.nonce,
      prompt: "select_account",
      redirect_uri: `${location.origin}/app`,
      response_type: "id_token",
      scope: "openid email profile",
      state: pending.state,
    })}`,
  );
}

function nonceOf(idToken: string): unknown {
  try {
    const part = idToken.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");

    return (JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "="))) as { nonce?: unknown }).nonce;
  } catch {
    return null;
  }
}

/**
 * What Google sent this page back with, or `null` on an ordinary open. Good
 * once: the address and the note about the trip are cleared as they are read,
 * and an answer to a trip this app did not start is refused, so nobody can be
 * signed in to someone else's account by a link.
 */
export function takeGoogleReturn(): GoogleReturn | null {
  const answer = new URLSearchParams(location.hash.slice(1));
  const idToken = answer.get("id_token");

  if (!answer.has("state") || (!idToken && !answer.has("error"))) return null;
  // Somebody signing in at a client's address: the page is already leading it on.
  if (googleTrip(answer.get("state"))) return null;

  const saved = localStorage.getItem(KEY);
  const pending = saved ? (JSON.parse(saved) as Pending) : null;

  localStorage.removeItem(KEY);
  // Before the router, the usage beacon or a copied link can see the token.
  history.replaceState(null, "", `/app${(idToken && pending?.next) || ""}`);

  if (!idToken) return { cancelled: answer.get("error") === "access_denied", ok: false };

  return pending && answer.get("state") === pending.state && nonceOf(idToken) === pending.nonce
    ? { idToken, next: pending.next, ok: true }
    : { cancelled: false, ok: false };
}
