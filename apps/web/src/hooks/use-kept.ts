"use client";

import { useEffect, useLayoutEffect, useState } from "react";

type Store = "localStorage" | "sessionStorage";

/**
 * `useState` for an object that a refresh keeps. It starts as `start`, which is also what the
 * server draws, and takes what was kept before the first paint. Only a change is written.
 */
export function useKept<T extends object>(store: Store, key: string, start: T) {
  const [first] = useState(start);
  const [value, setValue] = useState(first);

  useLayoutEffect(() => {
    try {
      const kept = window[store].getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the server has no storage to read
      if (kept) setValue({ ...first, ...(JSON.parse(kept) as T) });
    } catch {
      // Blocked, or not ours: start afresh.
    }
  }, [first, key, store]);

  useEffect(() => {
    if (value === first) return;
    try {
      window[store].setItem(key, JSON.stringify(value));
    } catch {
      // Blocked or full: it lasts until the page is left.
    }
  }, [first, key, store, value]);

  return [value, setValue] as const;
}

/** Once it is sent, the page starts from what the server has. */
export function forgetKept(store: Store, key: string) {
  try {
    window[store].removeItem(key);
  } catch {}
}
