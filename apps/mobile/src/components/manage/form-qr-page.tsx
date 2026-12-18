import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useRef } from "react";
import { Pressable, Share, View } from "react-native";
import { captureRef } from "react-native-view-shot";

import { Glyph, type GlyphName } from "@/components/ui/glyph";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import type { AdmissionFormLink, AdmissionForms } from "@/lib/admission-form-api";
import { adminQuery } from "@/lib/admin-queries";
import { logo } from "@/constants/branding";
import { saveToDevice } from "@/lib/documents";
import { toastError, toastSuccess } from "@/lib/toast";

const CARD_GREEN = "#0a8a4b";
const WORDMARK = logo.wordmark;
const CORNERS = [
  { key: "tl", style: { borderLeftWidth: 3, borderTopLeftRadius: 8, borderTopWidth: 3, left: 0, top: 0 } },
  { key: "tr", style: { borderRightWidth: 3, borderTopRightRadius: 8, borderTopWidth: 3, right: 0, top: 0 } },
  { key: "bl", style: { borderBottomLeftRadius: 8, borderBottomWidth: 3, borderLeftWidth: 3, bottom: 0, left: 0 } },
  { key: "br", style: { borderBottomRightRadius: 8, borderBottomWidth: 3, borderRightWidth: 3, bottom: 0, right: 0 } },
] as const;

/**
 * The scanner's second page: the hostel's admission form as a QR.
 *
 * Shown to somebody standing at the desk who has no ID card. They scan it with
 * their own phone camera, it opens in the app if they have it and in the
 * browser if not, they fill the form, and it lands on the Residents tab with a
 * bell. The card is the printed one (logo, QR, branch details, Powered by), and
 * Save QR writes that card as a PNG.
 */
export function FormQrPage() {
  const { colors } = useAppTheme();
  const linkQuery = adminQuery.admissionFormLink();
  const link = useResource<AdmissionFormLink>(linkQuery.load, {
    cacheKey: linkQuery.key,
    topics: linkQuery.topics,
  });
  const formsQuery = adminQuery.admissionForms();
  const forms = useResource<AdmissionForms>(formsQuery.load, {
    cacheKey: formsQuery.key,
    topics: formsQuery.topics,
  });
  const data = link.data;
  const cardRef = useRef<View>(null);
  const saveCard = async () => {
    if (!cardRef.current || !data) return;
    try {
      const uri = await captureRef(cardRef, { format: "png", quality: 1, result: "tmpfile" });
      await saveToDevice({ extension: "png", fileName: `${data.hostelName || "hostel"} QR`, label: "Your QR", mimeType: "image/png", uri });
    } catch {
      toastError("Could not save the QR.");
    }
  };
  const waiting = forms.data?.waiting ?? 0;

  return (
    <View className="flex-1 items-center justify-between px-6">
      <View className="w-full max-w-sm items-center gap-5">
        {/* The printed card (web's FormQrCard): logo only if the hostel has one, QR in green corners, Powered by. */}
        <View className="w-full items-center rounded-3xl bg-white px-5 pb-4 pt-5" collapsable={false} ref={cardRef}>
          <View className="flex-row items-center gap-2.5">
            {data?.logoUrl ? (
              <Image contentFit="contain" source={{ uri: data.logoUrl }} style={{ borderRadius: 8, height: 36, width: 36 }} />
            ) : null}
            <Text className="text-lg font-bold text-neutral-950" numberOfLines={1}>
              {data?.hostelName || " "}
            </Text>
          </View>
          <Text className="mt-3 text-xs font-bold uppercase tracking-widest" style={{ color: CARD_GREEN }}>
            Scan to join
          </Text>
          <View className="relative mt-1.5 p-3">
            {CORNERS.map((corner) => (
              <View key={corner.key} style={[corner.style, { borderColor: CARD_GREEN, height: 22, position: "absolute", width: 22 }]} />
            ))}
            {data?.qrDataUrl ? (
              <Image
                accessibilityLabel="QR code for the admission form"
                cachePolicy="memory-disk"
                source={{ uri: data.qrDataUrl }}
                style={{ height: 200, opacity: data.enabled ? 1 : 0.3, width: 200 }}
              />
            ) : (
              <View className="h-[200px] w-[200px] items-center justify-center rounded-xl bg-neutral-100 px-4">
                {link.error ? <Text className="text-center text-sm text-neutral-600">{link.error}</Text> : null}
              </View>
            )}
          </View>
          {data?.address ? <Text className="mt-2 text-center text-sm text-neutral-600">{data.address}</Text> : null}
          {data?.phone ? <Text className="mt-0.5 text-center text-sm text-neutral-900">{data.phone}</Text> : null}
          <View className="mb-2.5 mt-3.5 h-px w-full bg-neutral-200" />
          <Text className="text-[11px] text-neutral-500">Powered by</Text>
          <Image contentFit="contain" source={WORDMARK} style={{ height: 20, marginTop: 4, width: 120 }} />
        </View>
        {data ? (
          <Text className="text-center text-xs" numberOfLines={1} selectable style={{ color: colors.mutedForeground }}>
            {data.url}
          </Text>
        ) : null}

        {data ? (
          <View className="flex-row gap-3">
            <GlassAction
              icon="share-social"
              label="Share link"
              onPress={() =>
                void Share.share({
                  message: `Fill the admission form for ${data.hostelName}:\n${data.url}`,
                }).catch(() => null)
              }
            />
            <GlassAction icon="download" label="Save QR" onPress={() => void saveCard()} />
            <GlassAction
              icon="copy"
              label="Copy link"
              onPress={async () => {
                await Clipboard.setStringAsync(data.url);
                toastSuccess("Link copied");
              }}
            />
          </View>
        ) : null}
      </View>

      {waiting > 0 ? (
        <Pressable
          accessibilityRole="button"
          className="w-full max-w-sm flex-row items-center gap-3 rounded-2xl border px-4 py-3.5 active:opacity-70"
          onPress={() => router.push("/manage/applications")}
          style={{ backgroundColor: colors.card, borderColor: colors.border }}
        >
          <Glyph color={colors.foreground} name="document-text" size={20} />
          <Text className="flex-1 text-sm font-semibold" style={{ color: colors.foreground }}>
            {waiting === 1 ? "1 form to check" : `${waiting} forms to check`}
          </Text>
          <Glyph color={colors.mutedForeground} name="chevron-forward" size={18} />
        </Pressable>
      ) : (
        <Text className="text-center text-xs" style={{ color: colors.mutedForeground }}>
          Filled forms appear on the Residents tab, and you get a notification.
        </Text>
      )}
    </View>
  );
}

function GlassAction({
  icon,
  label,
  onPress,
}: {
  icon: GlyphName;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="flex-row items-center gap-2 rounded-full border px-4 py-2.5 active:opacity-70"
      onPress={onPress}
      style={{ backgroundColor: colors.card, borderColor: colors.border }}
    >
      <Glyph color={colors.foreground} name={icon} size={16} />
      <Text className="text-sm font-semibold" style={{ color: colors.foreground }}>
        {label}
      </Text>
    </Pressable>
  );
}
