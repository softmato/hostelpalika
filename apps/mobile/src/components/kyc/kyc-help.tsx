import { useState } from "react";
import { Linking, View } from "react-native";

import { useKycText } from "@/components/kyc/kyc-lang";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { Sheet } from "@/components/ui/sheet";
import { YoutubeVideo } from "@/components/youtube-video";
import { useSiteConfig } from "@/hooks/use-site-config";
import { KYC_VIDEO } from "@hostel/constants/kyc-ne";

/** Opens the dialler on our support number; null when Website Config has none. */
export function useCallSupport() {
  const { identity } = useSiteConfig().config;
  const phone = identity.supportLines?.[0]?.phone || identity.supportPhone;
  return phone ? () => void Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`) : null;
}

/** Stuck on the form: a person on the phone, or the film. */
export function KycHelp() {
  const t = useKycText();
  const call = useCallSupport();
  const [watching, setWatching] = useState(false);

  return (
    <Card className="px-4" padding="p-0">
      {call ? <ListRow icon="call" onPress={call} title={t("Call us, we'll do it with you")} /> : null}
      <ListRow className={call ? "border-t border-border" : ""} icon="play-circle" onPress={() => setWatching(true)} title={t("Watch how")} />
      <Sheet fitContent onClose={() => setWatching(false)} open={watching} title="Hostel KYC">
        <View className="pb-4">{watching ? <YoutubeVideo video={KYC_VIDEO} /> : null}</View>
      </Sheet>
    </Card>
  );
}
