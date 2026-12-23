import { jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";

import {
  ACCESS_TOKEN_COOKIE,
  hasSessionCookie,
  readAccessTokenCookie,
  readRefreshTokenCookieValue,
} from "@/lib/auth-cookies";
import { apiBase } from "@/lib/server-api";
import { isAuthBypassEnabled } from "@/lib/auth-bypass";
import { isPinUnlocked } from "@/lib/lock-pin-cookie";
import {
  isHostelWorkspacePath,
  isPortalFrontDoor,
  landingPathForRole,
  PORTAL_DELETED_HOME,
  PORTAL_ONLY_ROLES,
  protectedRouteRuleForPath,
} from "@/lib/route-access";
import { Role } from "@/lib/roles";

function accessSecret() {
  const secret = process.env.JWT_ACCESS_SECRET;

  if (!secret) {
    throw new Error("JWT_ACCESS_SECRET is required for protected routes.");
  }

  return new TextEncoder().encode(secret);
}

function redirectToLogin(request: NextRequest, error?: string) {
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );

  if (error) {
    loginUrl.searchParams.set("error", error);
  }

  return NextResponse.redirect(loginUrl);
}

/** The account has an app-lock PIN this browser has not typed this session. */
function redirectToUnlock(request: NextRequest) {
  const unlockUrl = request.nextUrl.clone();
  unlockUrl.pathname = "/unlock";
  unlockUrl.search = "";
  unlockUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);

  return NextResponse.redirect(unlockUrl);
}

function redirectHome(request: NextRequest) {
  const homeUrl = request.nextUrl.clone();
  homeUrl.pathname = "/";
  homeUrl.search = "";

  return NextResponse.redirect(homeUrl);
}

/**
 * The hostel workspace this navigation was made from, on this site only. The
 * site is the `Host` the browser asked for: in a container `nextUrl.host` is the
 * address Next listens on (`0.0.0.0:3000`), so no link ever matched it.
 */
function workspaceOfReferer(request: NextRequest) {
  try {
    const from = new URL(request.headers.get("referer") ?? "");

    return from.host === (request.headers.get("host") ?? request.nextUrl.host) && isHostelWorkspacePath(from.pathname)
      ? from.pathname.split("/")[1]
      : null;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // App/PWA API requests authorize their explicit bearer token, independently
  // of any website cookie. Do not rotate an unrelated cookie in front of them.
  if (pathname.startsWith("/api/") &&
      (request.headers.has("authorization") || request.headers.get("x-hostelhub-client") === "mobile")) {
    return NextResponse.next();
  }

  /* 0. A portal account opening the site or Sign in lands in its portal instead. */
  if (isPortalFrontDoor(pathname)) {
    return sendPortalAccountsHome(request);
  }

  /* 1. Skip auth in development / UI-preview mode (never in production) */
  if (isAuthBypassEnabled()) {
    return NextResponse.next();
  }

  /* 2. Auth guard for protected routes */
  const rule = protectedRouteRuleForPath(pathname);

  if (!rule) {
    return isSoftSessionPath(pathname) ? keepSessionAlive(request) : NextResponse.next();
  }

  const refuse = (error?: string) =>
    rule.refuseTo === "home" ? redirectHome(request) : redirectToLogin(request, error);

  let claims = await claimsFromAccessToken(readAccessTokenCookie(request.cookies));
  let refreshed: Refreshed | null = null;

  /*
   * The access cookie dies with its 15-minute token, and a page load never goes
   * through the client's 401 → refresh path. Refresh here, from the refresh
   * cookie, so an idle tab or a fresh navigation keeps the session.
   */
  if (!claims) {
    try {
      refreshed = await refreshFromCookie(request);
    } catch {
      return new NextResponse("We could not refresh your session. Please reload to try again.", {
        status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" },
      });
    }
    claims = refreshed ? await claimsFromAccessToken(refreshed.accessToken) : null;
  }

  if (!claims) {
    return hasSessionCookie(request.cookies) ? refuse("session_expired") : refuse();
  }

  const { role } = claims;
  /*
   * A superadmin helping a hostel opens its own portal in another tab. Whether a
   * support session is really open is the API's to say (the layout asks it); here
   * the render only learns which hostel, overwriting anything the client sent.
   */
  const supportSlug = role === Role.SUPERADMIN && isHostelWorkspacePath(pathname) ? pathname.split("/")[1] : null;
  const withSession = (response: NextResponse) =>
    refreshed ? withRotatedCookies(response, refreshed) : response;

  // `roles: null` means the route only asks that somebody is signed in, which
  // the valid token above has already established.
  if (!rule.roles || rule.roles.includes(role) || supportSlug) {
    // Before anything of the portal renders: the PIN, once per browser session.
    if (claims.lockPin && !(await isPinUnlocked(request.cookies, claims.userId, claims.sessionId))) {
      return withSession(redirectToUnlock(request));
    }

    if (!refreshed && !supportSlug) {
      return NextResponse.next();
    }

    // Hand the new token to this same request too, so server components that
    // read the access cookie don't render signed-out.
    if (refreshed) request.cookies.set(ACCESS_TOKEN_COOKIE, refreshed.accessToken);

    const headers = new Headers(request.headers);
    if (supportSlug) headers.set("x-hostel-id", supportSlug);

    return withSession(NextResponse.next({ request: { headers } }));
  }

  if (rule.refuseTo === "home") {
    return withSession(redirectHome(request));
  }

  // A link inside a support tab that still says `/hostel-admin/…` (a bell row):
  // the page it was clicked on names the hostel. Owners get this from the page itself.
  if (role === Role.SUPERADMIN && rule.prefix === "/hostel-admin") {
    const from = workspaceOfReferer(request);

    if (from) {
      const target = request.nextUrl.clone();
      target.pathname = `/${from}/admin${pathname.slice(rule.prefix.length)}`;

      return withSession(NextResponse.redirect(target));
    }
  }

  // An owner whose hostel left the platform is PUBLIC again; their old portal
  // address lands them home with the claim-back modal (none, if nothing is held).
  if (role === Role.PUBLIC && isHostelWorkspacePath(pathname)) {
    return withSession(NextResponse.redirect(new URL(PORTAL_DELETED_HOME, request.url)));
  }

  const landingPath = landingPathForRole(role);

  if (landingPath) {
    const landingUrl = request.nextUrl.clone();
    landingUrl.pathname = landingPath;
    landingUrl.search = "";

    return withSession(NextResponse.redirect(landingUrl));
  }

  return withSession(redirectToLogin(request, "forbidden"));
}

/**
 * Every page and API call renews a dead session before it is handled, so no
 * request is ever answered signed-out for someone who is signed in. The access
 * cookie dies with its 15-minute token, and optional-auth reads (the community,
 * `/auth/me` in the header) never 401 — without this they would render
 * "Sign in" first and only recover after a client refresh.
 *
 * The auth routes that manage tokens themselves are left alone: refreshing in
 * front of `/auth/refresh` or `/auth/logout` would rotate the token they are
 * about to act on.
 */
function isSoftSessionPath(pathname: string) {
  return !pathname.startsWith("/api/v1/auth/") || pathname === "/api/v1/auth/me";
}

/**
 * A front door asked for by someone signed in: a portal role goes to its
 * landing page on the server, before the page renders. Anyone else gets the
 * page, with a dead access cookie renewed on the way like any soft-session path.
 */
async function sendPortalAccountsHome(request: NextRequest) {
  let claims = await claimsFromAccessToken(readAccessTokenCookie(request.cookies));
  const refreshed = claims ? null : await refreshFromCookie(request).catch(() => null);

  if (refreshed) {
    claims = await claimsFromAccessToken(refreshed.accessToken);
  }

  const withSession = (response: NextResponse) =>
    refreshed ? withRotatedCookies(response, refreshed) : response;
  const landingPath = claims && PORTAL_ONLY_ROLES.has(claims.role)
    ? landingPathForRole(claims.role)
    : null;

  if (landingPath && landingPath !== "/") {
    const landingUrl = request.nextUrl.clone();
    landingUrl.pathname = landingPath;
    landingUrl.search = "";

    return withSession(NextResponse.redirect(landingUrl));
  }

  if (!refreshed) {
    return NextResponse.next();
  }

  request.cookies.set(ACCESS_TOKEN_COOKIE, refreshed.accessToken);

  return withSession(NextResponse.next({ request: { headers: request.headers } }));
}

async function keepSessionAlive(request: NextRequest) {
  if (
    !readRefreshTokenCookieValue(request.cookies) ||
    (await claimsFromAccessToken(readAccessTokenCookie(request.cookies)))
  ) {
    return NextResponse.next();
  }

  const refreshed = await refreshFromCookie(request).catch(() => null);

  if (!refreshed) {
    return NextResponse.next();
  }

  request.cookies.set(ACCESS_TOKEN_COOKIE, refreshed.accessToken);

  return withRotatedCookies(NextResponse.next({ request: { headers: request.headers } }), refreshed);
}

async function claimsFromAccessToken(token: string | undefined) {
  if (!token) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, accessSecret());

    return payload.tokenType === "access" &&
      payload.sub &&
      typeof payload.role === "string"
      ? {
          lockPin: payload.lockPin === true,
          role: payload.role as Role,
          sessionId: typeof payload.sessionId === "string" ? payload.sessionId : undefined,
          userId: payload.sub,
        }
      : null;
  } catch {
    return null;
  }
}

type Refreshed = { accessToken: string; setCookies: string[] };

/**
 * Renews the session through the API's `POST /api/v1/auth/refresh` with this
 * browser's cookies, and hands back the new access token plus the rotated
 * cookies the API set, for the response. `null` when the session is dead.
 */
async function refreshFromCookie(request: NextRequest): Promise<Refreshed | null> {
  if (!readRefreshTokenCookieValue(request.cookies)) {
    return null;
  }

  const response = await fetch(`${apiBase()}/api/v1/auth/refresh`, {
    cache: "no-store",
    headers: { accept: "application/json", cookie: request.headers.get("cookie") ?? "" },
    method: "POST",
  });

  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`Session refresh failed (${response.status})`);

  const body = (await response.json()) as { data?: { accessToken?: string } };

  return body.data?.accessToken
    ? { accessToken: body.data.accessToken, setCookies: response.headers.getSetCookie() }
    : null;
}

/** The rotated session cookies, exactly as the API set them. */
function withRotatedCookies(response: NextResponse, refreshed: Refreshed) {
  for (const cookie of refreshed.setCookies) response.headers.append("set-cookie", cookie);

  return response;
}

/*
 * On Vercel this proxy is a function, so every request it matches is billed CPU
 * — including hits the CDN would otherwise answer from cache. It used to match
 * every non-static path; now it runs only where it has work to do.
 *
 * Literals only: Next reads this object statically, so the cookie names cannot
 * come from `auth-cookies.ts` (legacy names included). Keep them in step with it.
 */
export const config = {
  matcher: [
    /* Protected portals — checked on every navigation. */
    "/platform/:path*",
    "/hostel-admin/:path*",
    /* Tenant-scoped hostel workspace: /{hostel-slug}/admin/... */
    "/:hostelSlug/admin/:path*",
    "/resident/:path*",
    "/guardian/:path*",
    "/cook/:path*",
    "/creator/:path*",
    "/team/:path*",
    "/hostel-registration-track-sheet",
    "/jobs/:path*",
    /*
     * Front doors (isPortalFrontDoor), for a signed-in browser only: a portal
     * account goes to its portal before the page renders.
     */
    { source: "/:door(login|signup)?", has: [{ key: "hostelpalika_access_token", type: "cookie" }] },
    { source: "/:door(login|signup)?", has: [{ key: "hostelhub_access_token", type: "cookie" }] },
    /*
     * Soft session (isSoftSessionPath): anywhere else, only when there is a
     * refresh cookie to renew from and the access cookie — which dies with its
     * 15-minute token — is gone. A signed-out visitor, a live session and the
     * phone app (bearer tokens, no cookies) never reach this function.
     */
    {
      source: "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|map|txt|xml|woff2?|webmanifest)$).*)",
      has: [{ key: "hostelpalika_refresh", type: "cookie" }],
      missing: [
        { key: "hostelpalika_access_token", type: "cookie" },
        { key: "hostelhub_access_token", type: "cookie" },
      ],
    },
    {
      source: "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|map|txt|xml|woff2?|webmanifest)$).*)",
      has: [{ key: "hostelhub_refresh", type: "cookie" }],
      missing: [
        { key: "hostelpalika_access_token", type: "cookie" },
        { key: "hostelhub_access_token", type: "cookie" },
      ],
    },
    {
      source: "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|map|txt|xml|woff2?|webmanifest)$).*)",
      has: [{ key: "hostelhub_refresh_token", type: "cookie" }],
      missing: [
        { key: "hostelpalika_access_token", type: "cookie" },
        { key: "hostelhub_access_token", type: "cookie" },
      ],
    },
  ],
};
