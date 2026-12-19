import { readApiError } from "@/lib/api-contract";
import { signInWithGoogle } from "@/lib/auth-api";
import { openConfirm } from "@/lib/confirm";

import { takeGoogleReturn } from "./google-redirect";
import { holdTokens, writeTokens } from "./session";

/**
 * The second half of `./google-redirect`, loaded by `web/entry.ts` before the
 * router reads the address. The tokens are saved and boot does the rest: it
 * waits for them (`holdTokens`), finds a session with no account, asks who it
 * is and opens their own home (`bootstrapSession`).
 */
const back = takeGoogleReturn();

function failed(message: string) {
  openConfirm({
    cancelLabel: "Close",
    confirmLabel: "Try again",
    message,
    // Loaded on use: the router remembers the address it finds when it loads,
    // and that must be after the token is off it.
    onConfirm: () => import("expo-router").then(({ router }) => router.push("/(auth)/login")),
    title: "Could not sign in with Google",
  });
}

if (back?.ok) {
  holdTokens(
    signInWithGoogle(back.idToken)
      .then(writeTokens)
      .catch((caught: unknown) => failed(readApiError(caught, "Check your connection and try again."))),
  );
} else if (back && !back.cancelled) {
  failed("Google's answer did not match this app. Try again.");
}
