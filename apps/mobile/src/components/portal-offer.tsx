import AsyncStorage from "@react-native-async-storage/async-storage";
import type { BrandAnswer } from "@hostel/brand/client-brand";
import { usePathname } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { StepHeading, useLockOfferDue } from "@/components/app-lock";
import { useKycNudgeDue } from "@/components/kyc-nudge";
import { Button } from "@/components/ui/button";
import { Sheet, useSheetUp } from "@/components/ui/sheet";
import { useAppSelector } from "@/hooks/redux";
import { useResource } from "@/hooks/use-resource";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import { openPortal } from "@/lib/open-portal";

const DISMISSED = "hostelpalika:portal-offer";

const loadMine = async () => unwrap(await api.get<ApiEnvelope<BrandAnswer>>("/public/brand", { params: { mine: 1 } }));
const loadNothing = async (): Promise<BrandAnswer | null> => null;

/**
 * In HostelPalika's app, for somebody whose hostel has an app of its own
 * (docs/NATIVE_BRANDING.md G3). Answered once, it does not come back on this phone.
 * Waits until every other sheet of a cold open is answered.
 */
export function PortalOffer() {
  const pathname = usePathname();
  const signedIn = useAppSelector((state) => state.auth.isReady && Boolean(state.auth.account));
  const { data } = useResource<BrandAnswer | null>(signedIn ? loadMine : loadNothing, {
    cacheKey: signedIn ? "own-portal" : undefined,
  });
  const lockOfferDue = useLockOfferDue();
  const kycFirst = useKycNudgeDue();
  const sheetUp = useSheetUp();
  const [open, setOpen] = useState(false);

  const brand = data?.brand ?? null;
  const host = brand?.host ?? null;
  const wanted =
    signedIn && Boolean(host) && !lockOfferDue && !kycFirst && !pathname.startsWith("/login") && !pathname.startsWith("/activate");

  useEffect(() => {
    if (!wanted || sheetUp) return;
    let live = true;
    const timer = setTimeout(() => {
      void AsyncStorage.getItem(DISMISSED)
        .catch(() => null)
        .then((dismissed) => live && dismissed !== host && setOpen(true));
    }, 4000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [host, sheetUp, wanted]);

  function close() {
    setOpen(false);
    if (host) void AsyncStorage.setItem(DISMISSED, host).catch(() => {});
  }

  if (!brand || !host) return null;

  return (
    <Sheet fitContent onClose={close} open={open && wanted}>
      <View className="pb-2 pt-4">
        <StepHeading icon="home" subtitle="Your hostel has its own portal. Use it for a better experience." title={brand.name} />
      </View>
      <View className="gap-3 pt-4">
        <Button label="Not now" onPress={close} variant="outline" />
        <Button
          label="Open"
          onPress={() => {
            close();
            void openPortal(host, brand).catch(() => {});
          }}
        />
      </View>
    </Sheet>
  );
}
