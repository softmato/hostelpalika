import { ApiBreaker, isStandbyMiss } from "@hostel/constants/api-failover";
import { clientOrigin } from "@hostel/shared/brand/our-hosts";

/**
 * The one setting that says where the browser reaches the API. Empty means this
 * origin, which is the deployed TS server today; at cut-over it becomes
 * `https://api.hostelpalika.com` (server/docs/ARCHITECTURE.md §11).
 *
 * Only `/api/` paths move, so an R2 URL or an already absolute one passes through.
 *
 * On a client's own address it is always that address: Caddy hands `/api/*` to Go there, so
 * no client domain is ever on the CORS list (docs/NATIVE_BRANDING.md §6).
 */
const API_ORIGIN = clientOrigin() ? "" : (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");

/** Go first; this origin's TS routes take over while Go is unreachable (api-failover.ts). */
const breaker = new ApiBreaker(API_ORIGIN, "");

export function apiUrl(path: string) {
  return path.startsWith("/api/") ? `${breaker.origin()}${path}` : path;
}

/**
 * Where to resend a request that {@link apiUrl} sent to the standby and the
 * standby had no route for (Next's HTML 404): Go, which has every route. Null
 * when there is no second origin to try.
 */
export function standbyMissUrl(path: string, sentTo: string, response: Response): string | null {
  if (!API_ORIGIN || !path.startsWith("/api/") || !isStandbyMiss(response)) return null;
  const go = `${API_ORIGIN}${path}`;
  return go === sentTo ? null : go;
}

/**
 * The hostel this page is working in, for staff with more than one (an owner
 * and their branches): the slug in `/{slug}/admin`. The server narrows every
 * request to it (`x-hostel-id`, see `activeHostel` in `api-auth.ts`); a page
 * outside a workspace sends nothing and gets the main hostel.
 */
export function workspaceSlug() {
  if (typeof window === "undefined") return null;

  return /^\/([^/]+)\/admin(?:\/|$)/.exec(window.location.pathname)?.[1] ?? null;
}

/**
 * An image a hostel-staff route serves, for `<img src>`: an image cannot send
 * `x-hostel-id`, so in a workspace its hostel travels as `?workspace=` — a
 * superadmin's support session is read from it. Any other URL is unchanged.
 */
export function workspaceImage(path: string) {
  const slug = workspaceSlug();

  if (!slug || !path.startsWith("/api/v1/hostel-admin/")) return path;

  return apiUrl(`${path}${path.includes("?") ? "&" : "?"}workspace=${slug}`);
}

/**
 * `fetch` for our API: on another host, cookies only travel when asked for. In
 * a workspace it names the hostel, as `browserApi` does.
 */
export function apiFetch(path: string, init?: RequestInit) {
  const options: RequestInit = { credentials: "include", ...init };

  if (!path.startsWith("/api/")) return fetch(path, options);

  const slug = workspaceSlug();

  if (slug) {
    const headers = new Headers(options.headers);
    if (!headers.has("x-hostel-id")) headers.set("x-hostel-id", decodeURIComponent(slug));
    options.headers = headers;
  }

  return breaker.fetch(path, options);
}

/**
 * Pusher's own auth request sends no cookies to another host, so channel
 * authorization goes through {@link apiFetch} with the same form body.
 */
export const pusherChannelAuth = {
  customHandler: (
    params: { channelName: string; socketId: string },
    callback: (error: Error | null, data: { auth: string } | null) => void,
  ) => {
    void apiFetch("/api/v1/realtime/auth", {
      body: new URLSearchParams({ channel_name: params.channelName, socket_id: params.socketId }),
      method: "POST",
    })
      .then((response) => {
        if (!response.ok) throw new Error(`Channel authorization failed (${response.status})`);
        return response.json() as Promise<{ auth: string }>;
      })
      .then(
        (data) => callback(null, data),
        (error: Error) => callback(error, null),
      );
  },
  endpoint: "/api/v1/realtime/auth",
  transport: "ajax" as const,
};
