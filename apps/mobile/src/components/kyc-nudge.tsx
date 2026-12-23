import { router, usePathname } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { View } from "react-native";

import { KYC_CACHE_KEY } from "@/components/manage/kyc-card";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { Sheet } from "@/components/ui/sheet";
import { Text } from "@/components/ui/text";
import { ROLE } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useGuideLang } from "@/hooks/use-guide";
import { useResource } from "@/hooks/use-resource";
import { getHostelKyc } from "@/lib/admin-api";
import { useKycLock } from "@/lib/kyc-lock";
import { kycProgress } from "@/lib/kyc-order";
import { kycNudgeText } from "@hostel/constants/kyc-ne";

/** "Later" lasts until the next cold open, like the update sheet. */
let dismissed = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A quick sign-up whose KYC our team has not been sent yet, still in its trial. */
function useKycUnsent() {
  const role = useAppSelector((state) => state.auth.account?.role);
  const { kyc, locked } = useKycLock();
  const [now] = useState(() => Date.now());
  const ended = Boolean(kyc?.trialEndsAt) && Date.parse(kyc!.trialEndsAt!) <= now;
  return role === ROLE.HOSTEL_ADMIN && locked && !ended && (kyc?.status === "DRAFT" || kyc?.status === "REJECTED");
}

/** The KYC sheet is up or about to be: the lock and notification offers wait their turn. */
export function useKycNudgeDue() {
  const unsent = useKycUnsent();
  const seen = useSyncExternalStore(subscribe, () => dismissed);
  return unsent && !seen;
}

/**
 * The first thing a new hostel's portal says, once it is on screen: the few
 * steps left, and what they open. Dressed as the "Update available" sheet, once
 * per cold open until the KYC is sent.
 */
export function KycNudge() {
  const due = useKycNudgeDue();
  const pathname = usePathname();
  // Never over the sign-up it follows, or the KYC it points at.
  const quiet = pathname.startsWith("/register-hostel") || pathname.startsWith("/manage/kyc") || pathname.startsWith("/login");
  return due && !quiet ? <NudgeSheet /> : null;
}

function NudgeSheet() {
  const { colors } = useAppTheme();
  const [lang] = useGuideLang();
  const kyc = useResource(getHostelKyc, { cacheKey: KYC_CACHE_KEY });
  const [open, setOpen] = useState(false);
  const loaded = kyc.data !== null || Boolean(kyc.error);

  // The portal first, then the sheet.
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => setOpen(true), 900);
    return () => clearTimeout(timer);
  }, [loaded]);

  function close() {
    setOpen(false);
    dismissed = true;
    listeners.forEach((listener) => listener());
  }

  const left = kyc.data ? kycProgress(kyc.data).left : 6;
  const text = kycNudgeText(lang, left);

  return (
    <Sheet fitContent onClose={close} open={open}>
      <View className="items-center gap-3 pb-2 pt-4">
        <View className="h-28 w-28 items-center justify-center rounded-full bg-brand-soft">
          <Glyph color={colors.brand} name="shield-checkmark" size={56} strokeWidth={2.4} />
        </View>
        <Text className="text-center" variant="title">{text.title}</Text>
        <Text className="text-center" variant="muted">{text.line}</Text>
      </View>
      <View className="gap-3 pt-4">
        <Button label={text.later} onPress={close} variant="outline" />
        <Button
          label={text.start}
          onPress={() => {
            close();
            router.push("/manage/kyc");
          }}
        />
      </View>
    </Sheet>
  );
}
