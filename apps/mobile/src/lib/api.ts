import { receiptNative } from "./receipt-native";
import { withSessionRefreshLock } from "@/lib/session-refresh-lock";
import { invalidateAllQueries } from "@/lib/query-cache";
/**
 * The single HTTP client.
 *
 * Three responsibilities, in order:
 *  1. Resolve the API base URL — the deployed origin, unless
 *     `EXPO_PUBLIC_API_URL` overrides it. See {@link resolveApiBaseUrl}.
 *  2. Attach the access token to every request, plus the mobile client header
 *     that makes `/auth/login` return `refreshToken` in the JSON body instead of
 *     a cookie (apps/web/src/lib/mobile-auth.ts).
 *  3. On 401: refresh once, replay the queued requests, and if the refresh
 *     itself fails, end the session properly — wipe every slice, purge what is
 *     on disk, and send the user to login.
 *
 * The refresh **rotates**: the server invalidates the token it was given and
 * returns a new one, so both tokens are written back. `lib/refresh-tokens.ts`
 * has the reasoning and the failure mode that follows from getting it wrong.
 */

import { clientOrigin } from "@hostel/brand/our-hosts";
import { ApiBreaker } from "@hostel/constants/api-failover";
import {
  create,
  isCancel,
  type AxiosError,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from "axios";

import { getRequestHostelId, loadActiveHostel } from "@/lib/active-hostel";
import { MOVED_TO } from "@/lib/client-brand";
import { SITE_URL } from "@/lib/site-url";
import { AUTH_CLIENT_HEADER, MOBILE_AUTH_CLIENT } from "@/lib/api-contract";
import {
  accessTokenNeedsRefresh,
  readRefreshOutcome,
  type RefreshResponseBody,
} from "@/lib/refresh-tokens";
import { clearTokens, readTokens, writeAccessToken, writeTokens } from "@/lib/session";

/**
 * The Go API (`server/`), where every build of this app talks unless
 * `EXPO_PUBLIC_API_URL` says otherwise. Moved off the web's own TS routes on
 * 2026-11-09; those stay as the standby (`lib/site-url.ts`).
 */
const PRODUCTION_API_URL = "https://api.hostelpalika.com";

function trimTrailingSlash(value?: string | null) {
  const trimmed = value?.trim();
  return trimmed ? trimmed.replace(/\/+$/, "") : "";
}

/**
 * The origin every request goes to.
 *
 * **Always the deployed app**, unless `EXPO_PUBLIC_API_URL` names something
 * else. There is no dev-machine branch and there must not be one again.
 *
 * There was: in a dev build it read the host Metro was served from and pointed
 * the API at port 3000 on that machine, on the theory that whoever runs Metro is
 * also running `npm run web:dev`. That is not how this project is worked on —
 * the phone talks to the deployed server, always — so what the branch actually
 * did was aim every request at a port with nothing behind it, and the failure it
 * produced was the worst kind: a `fetch` with no timeout, aimed at a private
 * address that neither answers nor refuses, hangs until the OS gives up. On the
 * claim screen that showed as "Opening your receipt…" and never anything else.
 * `10.0.2.2` made it worse still, because that address means the host machine
 * only on the Android *emulator* and means nothing at all on a real handset.
 *
 * So: one origin, named in one place, the same in every build.
 *
 * `EXPO_PUBLIC_API_URL` remains the override, and `eas.json` sets it explicitly
 * on `preview` and `production`. Point it at a LAN address when you genuinely do
 * want a local server — that is a deliberate choice someone typed, not a guess
 * this function made from the Metro host.
 */
export function resolveApiBaseUrl() {
  // The web build on a client's own address: Caddy hands its `/api/*` to Go. So does a phone
  // app's whose client has another address now than the one it was built with.
  return clientOrigin() ?? (MOVED_TO ? `https://${MOVED_TO}` : null) ?? (trimTrailingSlash(process.env.EXPO_PUBLIC_API_URL) || PRODUCTION_API_URL);
}

export const API_BASE_URL = resolveApiBaseUrl();

/**
 * Go first; the website's TS routes ({@link SITE_URL}) while Go is unreachable — the web's own
 * breaker (`@hostel/constants/api-failover`), fed by the axios clients below.
 * URLs built by hand from `API_BASE_URL` (downloads, `<Image>` sources, the
 * native modules) stay on Go. ponytail: those have no failover; route them
 * through `apiBreaker.origin()` if a Go outage ever lasts long enough to matter.
 */
export const apiBreaker = new ApiBreaker(API_BASE_URL, clientOrigin() ?? SITE_URL);

/**
 * POSTs that work through a whole hostel. The server gives them minutes
 * (`routeBudgets` in `server/internal/router/router.go`); giving up at 20 seconds
 * said "failed" about work that was still going on.
 */
export const LONG_POSTS =
  /\/(residents\/existing\/(add|one)|residents\/join-requests\/[^/]+|finance\/(billing-runs|fee-schedules|rent-concessions|events\/bulk-approve|statements(\/[^/]+\/approve-matched)?))$/;

/** A request already resent to the standby keeps that origin. */
type FailoverConfig = InternalAxiosRequestConfig & { onStandby?: boolean };

function createClient(): AxiosInstance {
  const client = create({
    baseURL: `${API_BASE_URL}/api/v1`,
    headers: {
      "Content-Type": "application/json",
      [AUTH_CLIENT_HEADER]: MOBILE_AUTH_CLIENT,
    },
    timeout: 20000,
  });

  client.interceptors.request.use((config) => {
    if (!(config as FailoverConfig).onStandby) config.baseURL = `${apiBreaker.origin()}/api/v1`;
    if (config.method === "post" && LONG_POSTS.test(config.url ?? "")) config.timeout = 300_000;
    return config;
  });

  // Registered first, so it runs before the ETag and 401 handlers see the answer.
  client.interceptors.response.use(
    (response) => {
      if (response.config.baseURL?.startsWith(API_BASE_URL)) apiBreaker.reportSuccess();
      return response;
    },
    (error: AxiosError) => {
      const config = error.config as FailoverConfig | undefined;
      const status = error.response?.status;
      const unreachable = !error.response || status === 502 || status === 504;

      if (!config || isCancel(error) || !unreachable || !config.baseURL?.startsWith(API_BASE_URL) || apiBreaker.primary === apiBreaker.standby) {
        return Promise.reject(error);
      }

      void apiBreaker.reportFailure();
      const method = (config.method ?? "get").toLowerCase();

      // A GET is safe to resend; a write only when Caddy answered for Go (it never saw it).
      if (method !== "get" && method !== "head" && !status) return Promise.reject(error);

      return client.request({ ...config, baseURL: `${SITE_URL}/api/v1`, onStandby: true } as FailoverConfig);
    },
  );

  return client;
}

/** Authenticated client. Use for everything except login/refresh. */
export const api = createClient();

/**
 * Conditional GETs (the server's `lib/etag.ts`): the last body of each GET is
 * kept in memory with its ETag and sent back as `If-None-Match`; a 304 replays
 * it, so an unchanged answer is not downloaded twice on mobile data. Registered
 * before the other request interceptors, so it runs last — after the branch
 * header is set, which is part of the key.
 */
const etagMemory = new Map<string, { data: unknown; etag: string }>();
const ETAG_MEMORY_CAP = 150;
const etagKey = (config: InternalAxiosRequestConfig) =>
  `${String(config.headers?.["x-hostel-id"] ?? "")} ${api.getUri(config)}`;

/**
 * axios's own 2xx rule, spelled out. Leaving `validateStatus` unset is not "the
 * default": axios resolves *every* status when it is missing, so a 422 came
 * back as a success with an error body (a bad referral code sailed through).
 */
const OK_STATUS = (status: number) => status >= 200 && status < 300;

api.interceptors.request.use((config) => {
  if ((config.method ?? "get").toLowerCase() !== "get") return config;

  const remembered = etagMemory.get(etagKey(config));

  if (remembered) {
    config.headers.set("If-None-Match", remembered.etag);
    config.validateStatus = (status) => (status >= 200 && status < 300) || status === 304;
  } else {
    // A failover resend copies the first attempt's headers; without a body to
    // replay here, a 304 from the other origin would arrive empty.
    config.headers.delete("If-None-Match");
    config.validateStatus = OK_STATUS;
  }

  return config;
});

api.interceptors.response.use((response) => {
  if ((response.config.method ?? "get").toLowerCase() !== "get") return response;

  const key = etagKey(response.config);

  if (response.status === 304) {
    const remembered = etagMemory.get(key);

    if (remembered) return { ...response, data: remembered.data, status: 200 };

    /*
     * A 304 with nothing to replay used to pass through with an empty body:
     * cached as an answer, saved to disk, and Home crashed on it at every start
     * (the white screen after an offline spell, 2026-11-16). Ask again in full.
     */
    response.config.headers.delete("If-None-Match");
    return api.request({ ...response.config, validateStatus: OK_STATUS });
  }

  const etag = response.headers?.etag as string | undefined;

  if (etag) {
    etagMemory.delete(key);
    etagMemory.set(key, { data: response.data, etag });
    if (etagMemory.size > ETAG_MEMORY_CAP) etagMemory.delete(etagMemory.keys().next().value as string);
  }

  return response;
});

/**
 * Unauthenticated client, and deliberately a *separate instance*: it has no
 * interceptors, so a 401 from `/auth/login` surfaces as "wrong password"
 * instead of triggering a refresh-and-logout cycle.
 */
export const publicApi = createClient();

/** Set by the store module on boot to avoid a require cycle (store → api → store). */
type SessionHandlers = {
  getAccessToken: () => string | null;
  onAccessToken: (token: string) => void;
  onSessionEnded: (reason: "EXPIRED" | "SUSPENDED") => Promise<void> | void;
};

let handlers: SessionHandlers | null = null;

export function bindSessionHandlers(next: SessionHandlers) {
  handlers = next;
}

/**
 * A rotated token that still reads as expiring means the phone's clock is off.
 * Remembered so that token is not refreshed again on every request.
 */
let skewedToken: string | null = null;

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  // The share extension may rotate while the main app is suspended.
  const stored = receiptNative ? await readTokens() : null;
  let token = receiptNative ? stored?.accessToken : handlers?.getAccessToken() ?? (await readTokens())?.accessToken;
  if (receiptNative && token && token !== handlers?.getAccessToken()) handlers?.onAccessToken(token);

  /*
   * Refresh *before* sending, not after a 401. An expired token on an
   * optional-auth read (the community feed) would otherwise paint the screen
   * signed-out for a round trip. Waking the app after an hour lands here too, so
   * the first request after resume already carries a live token.
   */
  if (token && token !== skewedToken && accessTokenNeedsRefresh(token)) {
    const rotated = await rotateAccessToken();

    if (rotated) {
      token = rotated;

      if (accessTokenNeedsRefresh(rotated)) {
        skewedToken = rotated;
      }
    }
  }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  // The branch the owner is working in. The server ignores an id the account
  // does not hold, so a stale one is harmless — it answers for the main hostel.
  await loadActiveHostel();

  const hostelId = getRequestHostelId();

  if (!config.headers.has("x-hostel-id") && hostelId) {
    config.headers["x-hostel-id"] = hostelId;
  }

  return config;
});

// Axios runs request interceptors in reverse order. Capture the branch first,
// before token refresh can yield and the owner can switch to another branch.
api.interceptors.request.use((config) => {
  if (!config.headers.has("x-hostel-id")) {
    config.headers.set("x-hostel-id", getRequestHostelId() ?? "");
  }
  return config;
}, undefined, { synchronous: true });

let refreshing = false;
let waiters: ((token: string | null) => void)[] = [];

function releaseWaiters(token: string | null) {
  const pending = waiters;
  waiters = [];
  pending.forEach((resolve) => resolve(token));
}

/**
 * Rotate the session because the **account** changed, not because a request
 * failed.
 *
 * Every API call is authorised from the claims inside the access token
 * (`payload.role` in `lib/api-auth.ts`), not from the user record. So a public
 * account that a hostel has just registered as a resident — scanned at the desk,
 * promoted by `promoteAccountToResident` — is a RESIDENT in the database and a
 * PUBLIC one to every request this phone makes, for as long as the token in hand
 * lives (`ACCESS_TOKEN_TTL`, 15 minutes by default). `/auth/me` reads the
 * database and so notices immediately; routing to the resident portal on the
 * strength of that alone lands them on a dashboard whose every call is refused.
 * `/auth/refresh` re-reads the user, so one rotation closes that window.
 *
 * Shares the interceptor's `refreshing` flag and its waiter queue, deliberately:
 * a second, independent refresh path racing the first is how the loser writes an
 * already-invalid rotated token and the session dies for good.
 *
 * **Never ends the session.** A failure here means the caller keeps the token it
 * already had, which still works — unlike the interceptor, this is not running
 * over a request that has already been refused.
 */
export async function rotateAccessToken(): Promise<string | null> {
  if (refreshing) {
    return new Promise((resolve) => {
      waiters.push(resolve);
    });
  }

  refreshing = true;

  try {
    const accessToken = await refreshStoredSession();
    releaseWaiters(accessToken);

    return accessToken;
  } catch {
    releaseWaiters(null);

    return null;
  } finally {
    refreshing = false;
  }
}

async function refreshStoredSession(): Promise<string | null> {
  if (receiptNative) {
    const token = await receiptNative.refreshSession(API_BASE_URL);
    if (token) handlers?.onAccessToken(token);
    else await handlers?.onSessionEnded("EXPIRED");
    return token;
  }
  const before = await readTokens();
  return withSessionRefreshLock(async () => {
    const tokens = await readTokens();
    if (!tokens) return null;
    // Another PWA window has already rotated while this one waited.
    if (before && tokens.refreshToken !== before.refreshToken) {
      handlers?.onAccessToken(tokens.accessToken);
      return tokens.accessToken;
    }
    const response = await publicApi.post<RefreshResponseBody>("/auth/refresh", {
      refreshToken: tokens.refreshToken,
    });
    const outcome = readRefreshOutcome(response.data);
    if (!outcome.ok) throw new Error("Invalid refresh response");
    if (outcome.refreshToken) {
      await writeTokens({ accessToken: outcome.accessToken, refreshToken: outcome.refreshToken });
    } else {
      await writeAccessToken(outcome.accessToken);
    }
    handlers?.onAccessToken(outcome.accessToken);
    return outcome.accessToken;
  });
}

api.interceptors.response.use(
  (response) => {
    // ponytail: any write stales the whole cache; scope by topic if refetch traffic shows up.
    if (response.config.method && response.config.method.toLowerCase() !== "get") {
      invalidateAllQueries();
    }

    return response;
  },
  async (error: AxiosError) => {
    const request = error.config as
      | (InternalAxiosRequestConfig & { _retried?: boolean })
      | undefined;

    // A frozen feature reached anyway (a deep link, an old screen): same prompt as its lock.
    if (
      error.response?.status === 423 &&
      (error.response.data as { errorCode?: string } | undefined)?.errorCode === "KYC_REQUIRED"
    ) {
      // Loaded on use: `kyc-lock` reaches expo-router, which this module must not.
      void import("@/lib/kyc-lock").then(({ promptKyc }) => promptKyc());
    }

    // A plan cap or the over-limit read-only: one sheet with the way out, wherever it was hit.
    const refusal = error.response?.data as { errorCode?: string; message?: string } | undefined;
    if (refusal?.errorCode === "PLAN_LIMIT_REACHED" || refusal?.errorCode === "PLAN_OVER_LIMIT") {
      void import("@/lib/plan-limit").then(({ promptPlanLimit }) =>
        promptPlanLimit({ code: refusal.errorCode!, message: refusal.message ?? "" }),
      );
    }

    if (!request || error.response?.status !== 401 || request._retried) {
      return Promise.reject(error);
    }

    // A refresh is already in flight — park this request rather than starting a
    // second one. Two parallel refreshes race, and the loser's rotated token is
    // already invalid by the time it is written.
    if (refreshing) {
      return new Promise((resolve, reject) => {
        waiters.push((token) => {
          if (!token) {
            reject(error);
            return;
          }

          request._retried = true;
          request.headers.Authorization = `Bearer ${token}`;
          resolve(api(request));
        });
      });
    }

    request._retried = true;
    refreshing = true;

    try {
      const accessToken = await refreshStoredSession();
      if (!accessToken) throw new Error("No saved session");
      releaseWaiters(accessToken);

      request.headers.Authorization = `Bearer ${accessToken}`;
      return api(request);
    } catch (refreshError) {
      releaseWaiters(null);
      const status = (refreshError as AxiosError)?.response?.status;
      // Offline, timeout, rate limiting and server failures are not revocations.
      // Keep the saved credentials so the next request can recover.
      if (status === 401 || status === 403) {
        await clearTokens();
        await handlers?.onSessionEnded(status === 403 ? "SUSPENDED" : "EXPIRED");
      }

      return Promise.reject(error);
    } finally {
      refreshing = false;
    }
  },
);
