import { PLATFORM_NAME, PLATFORM_PLAY_STORE_URL, PLATFORM_SITE_URL } from "@hostel/brand/brand";
import { useState } from "react";
import { Linking, Platform } from "react-native";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { BUILT_NAME } from "@/lib/client-brand";

/**
 * In a client's phone app whose branding is over (docs/NATIVE_BRANDING.md §4). Off: it still
 * works, so our app is offered once an opening. Ended: this card is all there is.
 */
export function ClientOver({ state }: { state: "ENDED" | "OFF" }) {
  const [open, setOpen] = useState(true);
  const ended = state === "ENDED";

  return (
    <ConfirmDialog
      cancelLabel={ended ? null : "Not now"}
      confirmLabel={`Get ${PLATFORM_NAME}`}
      message={`${BUILT_NAME} is on ${PLATFORM_NAME} now. Your account, bills and history are all there. Sign in the same way.`}
      onClose={() => setOpen(ended)}
      onConfirm={() => void Linking.openURL(Platform.OS === "android" ? PLATFORM_PLAY_STORE_URL : PLATFORM_SITE_URL)}
      open={open}
      title="We have moved"
    />
  );
}
