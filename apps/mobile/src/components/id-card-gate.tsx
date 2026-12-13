import { router } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";

import { MenuGroup, SignOutRow } from "@/components/more-menu";
import { SosHeaderButton } from "@/components/sos-header-button";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Lottie } from "@/components/ui/lottie";
import { Screen } from "@/components/ui/screen";
import { Text } from "@/components/ui/text";
import { useAppSelector } from "@/hooks/redux";
import { useResource } from "@/hooks/use-resource";
import { residentQuery } from "@/lib/resident-queries";

/**
 * The resident's portal, shut until their ID card is complete — the hostel keeps
 * those details on file. SOS and signing out stay open.
 *
 * Only an answer of "no card" shuts it: while the card is loading, or when it
 * cannot be loaded, the portal shows as usual.
 */
export function IdCardGate({ children }: { children: ReactNode }) {
  const account = useAppSelector((state) => state.auth.account);
  const query = residentQuery.identity();
  const identity = useResource(query.load, { cacheKey: query.key, topics: query.topics });

  // A temporary access login is not the resident, so it is never asked.
  if (!identity.data || identity.data.identity.hasProfile || account?.viaTemporaryCredential) {
    return children;
  }

  return (
    <Screen
      footer={<Button label="Continue" onPress={() => router.push("/id-card/edit")} />}
      header={<AppBar actions={<SosHeaderButton />} title="Finish your ID card" />}
      scroll
    >
      <View className="items-center gap-3 pt-6">
        <Lottie size={200} source={require("../../assets/lottie/id-card-creation-shett.lottie")} />
        <Text className="text-center" variant="muted">
          {identity.data.profile
            ? "Your hostel filled in part of it. Check the details and add what is missing."
            : "Your hostel needs these details. You fill them in once."}
        </Text>
      </View>
      <View className="pt-8">
        <MenuGroup>
          <SignOutRow />
        </MenuGroup>
      </View>
    </Screen>
  );
}
