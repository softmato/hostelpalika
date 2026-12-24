import type { NextResponse } from "next/server";

import { signPurposeToken, verifyPurposeToken } from "@/lib/auth";
import { cookieDomain, expireHostOnlyCopies } from "@/lib/session-cookies";

/**
 * Proof that this browser typed the account's app-lock PIN for this session.
 *
 * A token whose access claims say `lockPin` is refused by every portal page
 * (`proxy.ts` → `/unlock`) and every API guard (`requireApiPrincipal`, 423)
 * until this cookie is present and names the same user *and* session — so a
 * new sign-in asks again, and a copied cookie is useless on another session.
 * No `maxAge`: it dies with the browser. The token inside lasts
 * {@link UNLOCK_IDLE_SECONDS}, and activity in a portal slides it
 * (`/auth/lock-pin/touch`) — so moving around never asks, walking away does.
 */
export const LOCK_PIN_UNLOCK_COOKIE = "hostelpalika_unlock";

/** Idle time before a portal asks for the PIN again. `portal-account.tsx` mirrors it. */
export const UNLOCK_IDLE_SECONDS = 30 * 60;

type CookieReader = { get(name: string): { value: string } | undefined };

export async function isPinUnlocked(cookies: CookieReader, userId: string, sessionId = "") {
  const token = cookies.get(LOCK_PIN_UNLOCK_COOKIE)?.value;

  if (!token) return false;

  try {
    const payload = await verifyPurposeToken(token, "lock-pin-unlock");
    return payload.sub === userId && payload.sessionId === sessionId;
  } catch {
    return false;
  }
}

export async function applyPinUnlockCookie(
  request: Parameters<typeof cookieDomain>[0],
  response: NextResponse,
  userId: string,
  sessionId = "",
) {
  const token = await signPurposeToken({
    claims: { sessionId },
    purpose: "lock-pin-unlock",
    ttlSeconds: UNLOCK_IDLE_SECONDS,
    userId,
  });

  const domain = await cookieDomain(request);

  response.cookies.set(LOCK_PIN_UNLOCK_COOKIE, token, {
    ...(domain ? { domain } : {}),
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  expireHostOnlyCopies(response, [LOCK_PIN_UNLOCK_COOKIE], domain);

  return response;
}
