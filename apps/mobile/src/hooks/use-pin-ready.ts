import { router } from "expo-router";

import { useAppSelector } from "@/hooks/redux";
import { toastError } from "@/lib/toast";

/**
 * Asked before a write the server checks the app lock PIN on. `openConfirm({ pin })`
 * just confirms for an account with no PIN, and the server would then refuse, so
 * this sends them to set one first. `why` is the line under "Set a PIN first".
 */
export function usePinReady(why: string) {
  const hasPin = useAppSelector((state) => state.auth.account?.hasLockPin === true);

  return () => {
    if (hasPin) return true;

    toastError("Set a PIN first", why);
    router.push("/settings?section=security");
    return false;
  };
}
