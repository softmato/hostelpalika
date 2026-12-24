import { ROLE } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";

/**
 * True for a superadmin, false for a moderator: the same line the web draws in
 * `route-access.ts`. A moderator looks after hostels, people, plan payments and
 * the inbox; bookings, the store, settings and the server are the owner's. The
 * API refuses either way — this only keeps a door that would not open off the
 * screen.
 */
export const usePlatformOwner = () => useAppSelector((state) => state.auth.account?.role === ROLE.SUPERADMIN);

/** In place of a loader the moderator may not call. */
export const loadNothing = async () => null;
