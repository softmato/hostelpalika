import { router } from "expo-router";

import { setActiveHostelId } from "@/lib/active-hostel";
import { homeOf, revalidateSession } from "@/lib/auth-session";
import { endSupportSession, openSupportSession, type SupportSession } from "@/lib/platform-owner-api";
import { clearQueryCache } from "@/lib/query-cache";
import { store } from "@/store";

/**
 * A superadmin inside one hostel's portal, for an hour.
 *
 * The server does the work: once a session is open, every request that names
 * that hostel is answered as its admin — `/auth/me` included — so re-reading the
 * account is what turns this phone into the hostel's portal, and re-reading it
 * without the hostel is what turns it back.
 */
export async function openSupport(hostelId: string, pin: string) {
  await enterSupport(await openSupportSession(hostelId, pin));
}

export async function enterSupport(session: SupportSession) {
  clearQueryCache();
  await setActiveHostelId(session.hostelId);
  await revalidateSession();

  const { account, isResidentActivated } = store.getState().auth;

  if (!account?.supportSession) {
    await setActiveHostelId(null);
    throw new Error("The portal did not open. Try again.");
  }

  router.replace(homeOf(account, isResidentActivated));
}

/** Ends it on the server, then hands the phone back. An already ended one just hands back. */
export async function leaveSupport() {
  const id = store.getState().auth.account?.supportSession?.id;

  // Home and More both watch the clock; the second one finds it done.
  if (!id) return;

  await endSupportSession(id).catch(() => undefined);

  await setActiveHostelId(null);
  clearQueryCache();
  await revalidateSession();

  const { account, isResidentActivated } = store.getState().auth;
  router.replace(homeOf(account, isResidentActivated));
}
