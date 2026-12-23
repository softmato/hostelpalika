import { useCallback, useEffect, useMemo } from "react";

import { useAppDispatch, useAppSelector } from "@/hooks/redux";
import { updateSavedHostels } from "@/lib/account-api";
import { listPublicHostels, type PublicHostel } from "@/lib/public-api";
import { adoptAccountIds, refreshedSnapshots, savedSnapshot } from "@/lib/saved-hostels";
import { store } from "@/store";
import { refreshSaved, toggleSaved, unsaveHostel } from "@/store/slices/savedSlice";

/**
 * The favourites list, and the one way to change it.
 *
 * Every heart in the app goes through `toggle`, so the snapshot written on save
 * is built one way — a second call site that stored an id and left the strings
 * off would render a blank card in the Favourites row and only on a device that
 * had saved that hostel.
 *
 * There is deliberately **no toast**. A heart fills and the phone taps back;
 * a message per tap on a row of six cards is noise.
 */
export function useSavedHostels() {
  const dispatch = useAppDispatch();
  const items = useAppSelector((state) => state.saved.items);

  const ids = useMemo(() => new Set(items.map((item) => item.id)), [items]);

  const signedIn = useAppSelector((state) => Boolean(state.auth.account));

  const toggle = useCallback(
    (hostel: PublicHostel) => {
      // The heart moves at once; the account catches up, or `useSavedSync` does next time.
      if (signedIn) {
        void updateSavedHostels(ids.has(hostel.id) ? { remove: [hostel.id] } : { add: [hostel.id] }).catch(() => undefined);
      }
      dispatch(toggleSaved(savedSnapshot(hostel)));
    },
    [dispatch, ids, signedIn],
  );

  /**
   * Unsaving from the Favourites row, which holds snapshots rather than
   * listings.
   *
   * Separate from `toggle` because that one takes a `PublicHostel` and builds a
   * snapshot from its photos, location and pricing before it can even decide it
   * is removing something. A stored favourite has none of those fields, so
   * calling `toggle` with a stub cast to `PublicHostel` would throw on the way
   * to deleting it.
   */
  const remove = useCallback(
    (id: string) => {
      if (signedIn) void updateSavedHostels({ remove: [id] }).catch(() => undefined);
      dispatch(unsaveHostel(id));
    },
    [dispatch, signedIn],
  );

  /**
   * Folds fresher prices and photos into whatever is already saved.
   *
   * Safe to call from an effect on every payload: `refreshedSnapshots` returns
   * `null` unless something actually differs, so an unchanged catalogue
   * dispatches nothing and writes nothing to disk.
   */
  const sync = useCallback(
    (hostels: PublicHostel[]) => {
      const next = refreshedSnapshots(items, hostels);

      if (next) {
        dispatch(refreshSaved(next));
      }
    },
    [dispatch, items],
  );

  return { ids, items, remove, sync, toggle };
}

/**
 * Binds this phone's hearts to the account once per sign-in, then shows the
 * account's list — the website's `syncSavedHostels`. Mounted once, at the root.
 */
export function useSavedSync() {
  const dispatch = useAppDispatch();
  const userId = useAppSelector((state) => state.auth.account?.id);

  useEffect(() => {
    if (!userId) return;

    let live = true;

    void (async () => {
      const ids = await updateSavedHostels({ add: store.getState().saved.items.map((item) => item.id) });
      const known = new Set(store.getState().saved.items.map((item) => item.id));
      // The public list is only fetched when the account has a heart this phone has never seen.
      const hostels = ids.some((id) => !known.has(id)) ? await listPublicHostels() : [];

      if (live) dispatch(refreshSaved(adoptAccountIds(store.getState().saved.items, ids, hostels)));
    })().catch(() => undefined);

    return () => {
      live = false;
    };
  }, [dispatch, userId]);
}
