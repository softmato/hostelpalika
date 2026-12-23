import { router } from "expo-router";
import { Pressable, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { Glyph } from "@/components/ui/glyph";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import { useGuideLang } from "@/hooks/use-guide";
import { getHostelKyc } from "@/lib/admin-api";
import { kycProgress } from "@/lib/kyc-order";
import { kycText, stepsLeft } from "@hostel/constants/kyc-ne";

export const KYC_CACHE_KEY = "admin:kyc";

/** Progress as a ring — read before it is counted. */
export function KycRing({ label, percent, size = 96 }: { /** Inside the ring, over the percent: "2/6". */ label?: string; percent: number; size?: number }) {
  const { colors } = useAppTheme();
  const stroke = size / 10;
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;

  return (
    <View style={{ height: size, width: size }}>
      <Svg height={size} style={{ transform: [{ rotate: "-90deg" }] }} width={size}>
        <Circle cx={size / 2} cy={size / 2} fill="none" r={radius} stroke={colors.muted} strokeWidth={stroke} />
        <Circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke={colors.primary}
          strokeDasharray={length}
          strokeDashoffset={length * (1 - percent / 100)}
          strokeLinecap="round"
          strokeWidth={stroke}
        />
      </Svg>
      <View className="absolute inset-0 items-center justify-center">
        <Text className="font-bold text-foreground" style={{ fontSize: size / 4.5 }}>
          {label ?? `${percent}%`}
        </Text>
      </View>
    </View>
  );
}

/**
 * Home nudge. Renders nothing once KYC is complete, or for a warden (403).
 * A quick sign-up's card stays until our team approves it, and says where the
 * review is (docs/QUICK_SIGNUP_KYC_TRIAL.md).
 */
export function KycCard() {
  const { colors } = useAppTheme();
  const kyc = useResource(getHostelKyc, { cacheKey: KYC_CACHE_KEY });
  const review = kyc.data?.review;
  const pending = Boolean(review) && review?.status !== "APPROVED";

  const [lang] = useGuideLang();

  if (!kyc.data) return null;

  const { done, left, percent, total } = kycProgress(kyc.data);

  if (!pending && !left) return null;

  const title =
    review?.status === "SUBMITTED"
      ? "KYC in review"
      : review?.status === "REJECTED"
        ? "KYC needs a change"
        : !pending
          ? "Finish setting up"
          : left
            ? `KYC: ${kycText(lang, stepsLeft(left))}`
            : "Send your KYC";
  const line =
    review?.status === "SUBMITTED"
      ? "We check it within 24 hours"
      : review?.status === "REJECTED"
        ? (review.note ?? "Fix it and submit again")
        : pending
          ? "Unlock every feature"
          : "Food, rules, rooms and more";

  return (
    <Pressable
      accessibilityLabel={`${title}, ${done} of ${total} done`}
      accessibilityRole="button"
      className="flex-row items-center gap-4 rounded-3xl border border-border bg-brand-soft p-4 active:opacity-70"
      onPress={() => router.push("/manage/kyc")}
    >
      <KycRing label={`${done}/${total}`} percent={percent} size={52} />
      <View className="flex-1">
        <Text className="font-bold text-foreground">{title}</Text>
        <Text className="text-muted-foreground" numberOfLines={2} variant="caption">
          {line}
        </Text>
      </View>
      <Glyph color={colors.primary} name="chevron-forward" size={20} />
    </Pressable>
  );
}
