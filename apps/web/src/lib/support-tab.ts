/**
 * Which support sessions still have their portal open in this browser. The
 * portal tab holds a Web Lock while it is up (`support-session-banner.tsx`), and
 * the browser drops it when the tab closes, however it closes: no "End" click
 * and no unload request needed. The Support page reads the locks and ends the
 * sessions left without a tab.
 */

const lockName = (sessionId: string) => `hostelpalika:support:${sessionId}`;

/** A lock gone this long is a closed tab, not a reload. */
const CLOSED_AFTER_MS = 15_000;
/** How long a portal may take to open. */
const OPENS_WITHIN_MS = 2 * 60_000;
/** A tab that went to another page itself (the plan's checkout) may come back until then. */
const AWAY_MS = 15 * 60_000;

type LeaveEvent = Event & { destination?: { sameDocument: boolean } };

/** Marks the portal tab as open until the returned release runs, or the tab closes. */
export function holdSupportTab(sessionId: string) {
  if (!navigator.locks) return () => {};

  const name = lockName(sessionId);
  const release = new AbortController();
  const { navigation } = window as { navigation?: EventTarget };

  forgetSupportTab(sessionId);
  // Fires for a link or a redirect out of the portal, never for a closed tab.
  navigation?.addEventListener(
    "navigate",
    (event) => {
      if ((event as LeaveEvent).destination?.sameDocument !== false) return;
      try {
        window.localStorage.setItem(name, String(Date.now()));
      } catch {
        // Blocked storage: leaving then counts as closing.
      }
    },
    { signal: release.signal },
  );
  void navigator.locks
    .request(name, { mode: "shared", signal: release.signal }, () =>
      new Promise<void>((resolve) => release.signal.addEventListener("abort", () => resolve())),
    )
    .catch(() => undefined);

  return () => release.abort();
}

/** Drops what an ended session, or one whose portal is back, left in storage. */
export function forgetSupportTab(sessionId: string) {
  try {
    window.localStorage.removeItem(lockName(sessionId));
  } catch {
    // Nothing was stored either.
  }
}

/** Those of `ids` whose portal tab is open or due back; null when this browser cannot tell. */
export async function openSupportTabs(ids: string[]): Promise<Set<string> | null> {
  if (!navigator.locks) return null;

  const { held = [] } = await navigator.locks.query();
  const names = new Set(held.map((lock) => lock.name));

  return new Set(
    ids.filter((id) => {
      if (names.has(lockName(id))) return true;
      try {
        return Date.now() - Number(window.localStorage.getItem(lockName(id)) ?? 0) < AWAY_MS;
      } catch {
        return false;
      }
    }),
  );
}

/** When each session was first seen without its tab. */
export type ClosedSince = Map<string, number>;

/** A portal was just sent to open: give it time to load before calling it closed. */
export function expectSupportTab(since: ClosedSince, sessionId: string, now = Date.now()) {
  since.set(sessionId, now + OPENS_WITHIN_MS);
}

/** The sessions whose portal tab is closed for good. Call it on every look, so `since` keeps up. */
export function closedPortals(since: ClosedSince, ids: string[], open: Set<string>, now = Date.now()) {
  return ids.filter((id) => {
    if (open.has(id)) {
      since.delete(id);
      return false;
    }
    const closedAt = since.get(id) ?? now;
    since.set(id, closedAt);
    return now - closedAt >= CLOSED_AFTER_MS;
  });
}
