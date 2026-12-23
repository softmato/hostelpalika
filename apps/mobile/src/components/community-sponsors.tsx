import { Image } from "expo-image";
import { Linking, Pressable, ScrollView, View } from "react-native";

import { Text } from "@/components/ui/text";
import { useResource } from "@/hooks/use-resource";
import { API_BASE_URL } from "@/lib/api";
import { type CommunitySponsor, countSponsorClick, getCommunitySponsors } from "@/lib/community-api";
import { absoluteMediaUrl } from "@/lib/media";

/** The website's sponsor rail as one row above the feed. Nothing booked, nothing drawn. */
export function CommunitySponsors() {
  const sponsors = useResource(getCommunitySponsors, { cacheKey: "community:sponsors" });

  if (!sponsors.data?.length) return null;

  return (
    <View className="gap-2 pb-4">
      <Text variant="caption">Sponsored</Text>
      <ScrollView contentContainerClassName="gap-3 pr-5" horizontal showsHorizontalScrollIndicator={false}>
        {sponsors.data.map((sponsor) => (
          <SponsorCard key={sponsor.id} sponsor={sponsor} />
        ))}
      </ScrollView>
    </View>
  );
}

function SponsorCard({ sponsor }: { sponsor: CommunitySponsor }) {
  const image = absoluteMediaUrl(
    sponsor.imageUrl || (sponsor.imageAssetId ? `/api/v1/files/${sponsor.imageAssetId}/url?variant=MEDIUM` : null),
    API_BASE_URL,
  );
  const link = /^https?:\/\//i.test(sponsor.linkUrl) ? sponsor.linkUrl : null;

  return (
    <Pressable
      accessibilityLabel={`Sponsored: ${sponsor.name}. ${sponsor.subtitle}`}
      accessibilityRole={link ? "link" : undefined}
      className="w-60 flex-row items-center gap-3 rounded-2xl border border-border bg-card p-3 active:opacity-80"
      disabled={!link}
      onPress={() => {
        if (!link) return;
        countSponsorClick(sponsor.id);
        void Linking.openURL(link).catch(() => undefined);
      }}
    >
      {image ? (
        <Image cachePolicy="memory-disk" contentFit="cover" source={{ uri: image }} style={{ borderRadius: 12, height: 52, width: 52 }} />
      ) : (
        <View
          className="h-[52px] w-[52px] items-center justify-center rounded-xl"
          style={{ backgroundColor: sponsor.accentColor }}
        >
          <Text className="font-semibold text-white">{sponsor.name.slice(0, 1).toUpperCase()}</Text>
        </View>
      )}
      <View className="flex-1 gap-0.5">
        <Text numberOfLines={1} variant="label">
          {sponsor.name}
        </Text>
        <Text numberOfLines={1} variant="caption">
          {sponsor.highlight || sponsor.subtitle}
        </Text>
        {link ? (
          <Text className="font-semibold text-primary" numberOfLines={1} variant="caption">
            {sponsor.ctaLabel}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
