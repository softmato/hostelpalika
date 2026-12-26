import { jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";

import {
  ACCESS_TOKEN_COOKIE,
  hasSessionCookie,
  readAccessTokenCookie,
  readRefreshTokenCookieValue,
} from "@/lib/auth-cookies";
import { BRAND_HOST_HEADER, CLIENT_BRAND_COOKIE, clientHost, UNNAMED_BRAND } from "@/lib/client-brand";
import { brandAt } from "@/lib/client-brand-server";
import { apiBase } from "@/lib/server-api";
import { isAuthBypassEnabled } from "@/lib/auth-bypass";
import { hostelShades, hostelTheme } from "@hostel/shared/brand/themes";
import { isPinUnlocked } from "@/lib/lock-pin-cookie";
import {
  isClientPage,
  isClientScreen,
  isHostelWorkspacePath,
  isPortalFrontDoor,
  landingPathForRole,
  PORTAL_DELETED_HOME,
  PORTAL_ONLY_ROLES,
  protectedRouteRuleForPath,
} from "@/lib/route-access";
import { Role } from "@/lib/roles";
import { siteUrl } from "@/lib/site";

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

/** On to the page. On a client's address a screen a link opens is that client's twin of it. */
function proceed(request: NextRequest, headers?: Headers) {
  const host = clientHost(request.headers);
  if (host) {
    // Where `/api` goes on to Go from here, Go has to hear whose address it was. Caddy says it on the VPS.
    headers = new Headers(headers ?? request.headers);
    headers.set(BRAND_HOST_HEADER, host);
  }
  const init = headers && { request: { headers } };
  if (!host || !isClientScreen(request.nextUrl.pathname)) return NextResponse.next(init);

  const twin = request.nextUrl.clone();
  twin.pathname = `/client${twin.pathname}`;

  return NextResponse.rewrite(twin, init);
}

export async function proxy(request: NextRequest) {
  const host = clientHost(request.headers);

  return host ? onClientAddress(request, host) : onOurAddress(request);
}

/** The files by which a browser or a Home Screen names an app, made for the client (`app/client`). */
const CLIENT_FILES: Record<string, string> = {
  "/apple-icon.png": "/client/brand-icon/180",
  "/favicon.ico": "/client/brand-icon/48",
  "/icon.png": "/client/brand-icon/192",
  "/manifest.webmanifest": "/client/manifest",
  "/notification-badge.png": "/client/brand-icon/192-badge",
  "/notification-icon.png": "/client/brand-icon/192",
  "/pwa-icon-192.png": "/client/brand-icon/192",
  "/pwa-icon-512.png": "/client/brand-icon/512",
  "/pwa-icon-maskable-512.png": "/client/brand-icon/512-maskable",
};

/** A file of ours that their pages may draw. Not every address with a dot: `/ref/a.b` is a page. */
const PUBLIC_FILE =
  /^\/(?:(?:\.well-known|brand|creators|home|lottie|mockups|native|payment-logos|share-guide|sounds)\/)?[^/]+\.[a-z0-9]+$|^\/(?:_next|uploads)\/.+\.[a-z0-9]+$/i;

function clientFile({ method, nextUrl: { pathname } }: NextRequest) {
  // Any screen of the phone web app is its one page. A receipt shared to it is a POST, and not for here.
  const appScreen = /^\/app(\/|$)/.test(pathname) && !/\.[a-z0-9]+$/i.test(pathname);
  if (method === "GET" && (appScreen || pathname === "/app/index.html")) return "/client/app-shell";

  return CLIENT_FILES[pathname];
}

/**
 * The same page on our site. Somebody signed in here goes by way of `/arrive`, which fetches
 * their session (docs/NATIVE_BRANDING.md G4); the phone web app keeps its own where only its
 * page can see it, so it always does.
 */
function wayBack({ cookies, nextUrl: { pathname, search } }: NextRequest, host: string) {
  const app = /^\/app(\/|$)/.test(pathname);
  const file = /\.[a-z0-9]+$/i.test(pathname);
  if (file || !(app || hasSessionCookie(cookies))) return `${pathname}${search}`;

  return `/arrive?${new URLSearchParams({ ...(app ? { app: "1" } : {}), from: host, next: `${pathname}${search}` })}`;
}

/**
 * A page of another site sent this write. The session cookies are SameSite=Lax, and every other
 * name under the client's domain (wow.com for portal.wow.com) is the same site to a browser.
 * The phone app and other servers send no Origin. Go: `crossSite`.
 */
function isCrossSite({ headers, method }: NextRequest, host: string) {
  const origin = headers.get("origin");
  if (!origin || ["GET", "HEAD", "OPTIONS"].includes(method)) return false;

  try {
    return new URL(origin).hostname !== host;
  } catch {
    return true; // "null"
  }
}

/**
 * A client's own address (docs/NATIVE_BRANDING.md §6). Whose it is and whether it is on is
 * the API's to say, so our switch works here however the client's DNS is set.
 */
async function onClientAddress(request: NextRequest, host: string) {
  const { pathname } = request.nextUrl;
  const answer = await brandAt(host, request.headers.get("cookie")).catch(() => undefined);

  if (answer === undefined) {
    return new NextResponse("This page could not be opened just now. Please reload to try again.", {
      status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" },
    });
  }
  if (!answer) {
    const message = "No hostel portal at this address.";

    return pathname.startsWith("/api/")
      ? NextResponse.json({ success: false, message, errorCode: "BRAND_NOT_FOUND" }, { status: 404 })
      : new NextResponse(message, { status: 404 });
  }

  if (pathname.startsWith("/api/") && isCrossSite(request, host)) {
    return NextResponse.json({ success: false, message: "This was sent from another website.", errorCode: "ORIGIN_NOT_ALLOWED" }, { status: 403 });
  }

  // Off: the same page on our site, so a link in an old mail still works. An open tab may finish what it is doing.
  // `/leave` stays: our site sends people back through it, to bring their session along.
  if (!pathname.startsWith("/api/") && pathname !== "/leave" && (answer.state === "OFF" || answer.state === "ENDED")) {
    return NextResponse.redirect(`${siteUrl()}${wayBack(request, host)}`);
  }

  // Their package has no phone web app: their portal opens in the browser instead.
  const noWebApp = answer.brand?.webApp === false && /^\/app(\/|$)/.test(pathname);
  const theirs = noWebApp ? undefined : clientFile(request);
  let response: NextResponse;
  if (theirs) {
    response = NextResponse.rewrite(new URL(theirs, request.url));
  } else if (pathname === "/.well-known/assetlinks.json") {
    // Which app may open this address's links. Never ours (`public/.well-known/`).
    const app = answer.androidApp;
    response = app
      ? NextResponse.json([
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: { namespace: "android_app", package_name: app.package, sha256_cert_fingerprints: app.certificates },
          },
        ], { headers: { "Cache-Control": "public, max-age=300" } })
      : new NextResponse(null, { status: 404 });
  } else if (pathname === "/robots.txt") {
    // Open on purpose: a search engine has to read a page to see that it says noindex.
    response = new NextResponse("User-agent: *\nDisallow:\n", { headers: { "content-type": "text/plain" } });
  } else if (pathname === "/sitemap.xml" || pathname.startsWith("/llms") || pathname === "/.well-known/apple-app-site-association") {
    response = new NextResponse(null, { status: 404 });
  } else if (!noWebApp && (pathname.startsWith("/api/") || isClientPage(pathname) || PUBLIC_FILE.test(pathname))) {
    response = await onOurAddress(request);
  } else {
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    login.search = "";
    response = NextResponse.redirect(login);
  }

  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  const { color, ...named } = answer.brand ?? UNNAMED_BRAND;
  // The shades too: the first paint cannot wait for the code that works them out.
  const brand = JSON.stringify({ ...named, color, shades: color ? hostelShades(hostelTheme(color)) : null });
  if (!pathname.startsWith("/api/") && request.cookies.get(CLIENT_BRAND_COOKIE)?.value !== brand) {
    response.cookies.set(CLIENT_BRAND_COOKIE, brand, { path: "/", sameSite: "lax", secure: request.nextUrl.protocol === "https:" });
  }

  return response;
}

async function onOurAddress(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // App/PWA API requests authorize their explicit bearer token, independently
  // of any website cookie. Do not rotate an unrelated cookie in front of them.
  if (pathname.startsWith("/api/") &&
      (request.headers.has("authorization") || request.headers.get("x-hostelhub-client") === "mobile")) {
    return proceed(request);
  }

  /* 0. A portal account opening the site or Sign in lands in its portal instead. */
  if (isPortalFrontDoor(pathname)) {
    return sendPortalAccountsHome(request);
  }

  /* 1. Skip auth in development / UI-preview mode (never in production) */
  if (isAuthBypassEnabled()) {
    return proceed(request);
  }

  /* 2. Auth guard for protected routes */
  const rule = protectedRouteRuleForPath(pathname);

  if (!rule) {
    return isSoftSessionPath(pathname) ? keepSessionAlive(request) : proceed(request);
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
      return proceed(request);
    }

    // Hand the new token to this same request too, so server components that
    // read the access cookie don't render signed-out.
    if (refreshed) request.cookies.set(ACCESS_TOKEN_COOKIE, refreshed.accessToken);

    const headers = new Headers(request.headers);
    if (supportSlug) headers.set("x-hostel-id", supportSlug);

    return withSession(proceed(request, headers));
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
  // A client's address has no public site to browse: whoever has a portal there goes to it.
  const portal = claims && landingPathForRole(claims.role);
  const host = clientHost(request.headers);
  const landingPath = claims && portal && (host ? isClientPage(portal) && (await belongsHere(request, host, refreshed)) : PORTAL_ONLY_ROLES.has(claims.role))
    ? portal
    : null;

  if (landingPath && landingPath !== "/") {
    const landingUrl = request.nextUrl.clone();
    landingUrl.pathname = landingPath;
    landingUrl.search = "";

    return withSession(NextResponse.redirect(landingUrl));
  }

  if (!refreshed) {
    return proceed(request);
  }

  request.cookies.set(ACCESS_TOKEN_COOKIE, refreshed.accessToken);

  return withSession(proceed(request, request.headers));
}

/** Is this session one of this client's? If not, the portal would send them back here, for ever. */
async function belongsHere(request: NextRequest, host: string, refreshed: Refreshed | null) {
  const token = refreshed?.accessToken ?? readAccessTokenCookie(request.cookies);
  const answer = await fetch(`${apiBase()}/api/v1/auth/me`, {
    cache: "no-store",
    headers: { authorization: `Bearer ${token}`, [BRAND_HOST_HEADER]: host },
  }).catch(() => null);

  return answer?.ok ?? false;
}

async function keepSessionAlive(request: NextRequest) {
  if (
    !readRefreshTokenCookieValue(request.cookies) ||
    (await claimsFromAccessToken(readAccessTokenCookie(request.cookies)))
  ) {
    return proceed(request);
  }

  const refreshed = await refreshFromCookie(request).catch(() => null);

  if (!refreshed) {
    return proceed(request);
  }

  request.cookies.set(ACCESS_TOKEN_COOKIE, refreshed.accessToken);

  return withRotatedCookies(proceed(request, request.headers), refreshed);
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

  const client = clientHost(request.headers);
  const response = await fetch(`${apiBase()}/api/v1/auth/refresh`, {
    cache: "no-store",
    headers: {
      accept: "application/json",
      cookie: request.headers.get("cookie") ?? "",
      // The renewed cookies are for the address the visitor is on.
      ...(client ? { [BRAND_HOST_HEADER]: client } : {}),
    },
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
    "/guide/:path*",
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
    /*
     * A client's own address: every page. Which names are ours is `OUR_HOST_PATTERN`
     * (`our-hosts.test.ts` compares them); the header is the standby's switch.
     */
    { source: "/((?!_next/static|_next/image).*)", missing: [{ type: "host", value: "(?:(?:(?:www|next|api)\\.)?hostelpalika\\.com|hostelpalika\\.softmato\\.com|.*\\.vercel\\.app|[^.]+|\\d+(?:\\.\\d+){3}|.*\\.local|\\[.*)" }] },
    { source: "/((?!_next/static|_next/image).*)", has: [{ key: "x-brand-host", type: "header" }] },
  ],
};
