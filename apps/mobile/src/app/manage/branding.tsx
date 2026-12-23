import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { BrandLockup } from "@/components/portal-shared";
import { Card, SectionHeader } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { type Branding, type BrandingSettings, getBrandingSettings, saveBranding } from "@/lib/branding-api";
import { prepareEvidenceForUpload } from "@/lib/evidence-image";
import { toastError, toastSuccess } from "@/lib/toast";
import { uploadAsset } from "@/lib/uploads";
import { PLATFORM_NAME } from "@hostel/brand/brand";
import { DEFAULT_HOSTEL_THEME, HOSTEL_THEMES, hostelTheme } from "@hostel/brand/themes";

/**
 * Settings → Branding: the hostel's name and logo at the top of the app, the
 * portal and resident mail, and the accent theme. Every plan sees it; below the
 * plan that includes it the form is locked and points to the plan screen. The
 * app icon and the splash stay the same for every hostel.
 */
export default function BrandingScreen() {
  const { colors, scheme } = useAppTheme();
  const settings = useResource<BrandingSettings>(getBrandingSettings, { cacheKey: "admin-branding" });
  const [draft, setDraft] = useState<Branding | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const header = <AppBar accent centerTitle showBack title="Branding" />;

  if (settings.loading) {
    return (
      <Screen header={header}>
        <SkeletonCard rows={3} />
      </Screen>
    );
  }

  const data = settings.data;
  if (settings.error || !data) {
    return (
      <Screen header={header}>
        <ErrorState message={settings.error ?? "Only the hostel owner can change this."} onRetry={settings.refresh} />
      </Screen>
    );
  }

  const form = draft ?? data.branding;
  const locked = !data.unlocked;

  async function pickLogo() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      toastError("Photos are off", "Allow photo access to add a logo.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;

    setUploading(true);
    try {
      const prepared = await prepareEvidenceForUpload({
        fileName: asset.fileName,
        height: asset.height,
        mimeType: asset.mimeType,
        uri: asset.uri,
        width: asset.width,
      });
      const logoAssetId = await uploadAsset(prepared, { accessLevel: "PUBLIC", label: "Logo" });
      setDraft({ ...form, logoAssetId, logoUrl: asset.uri });
    } catch (error) {
      toastError("Could not upload the logo", readApiError(error));
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const saved = await saveBranding({ displayName: form.displayName.trim(), logoAssetId: form.logoAssetId, theme: form.theme });
      settings.setData((current) => (current ? { ...current, ...saved } : current));
      setDraft(null);
      toastSuccess("Branding saved");
    } catch (error) {
      toastError("Could not save", readApiError(error));
    } finally {
      setSaving(false);
    }
  }

  const dirty =
    draft !== null &&
    (draft.displayName.trim() !== data.branding.displayName ||
      draft.logoAssetId !== data.branding.logoAssetId ||
      draft.theme !== data.branding.theme);
  const shownName = form.displayName.trim() || null;
  const isOurs = !shownName && !form.logoUrl && form.theme === DEFAULT_HOSTEL_THEME;
  const shades = hostelTheme(form.theme);
  const accent = shades[scheme].accent;
  const hero = scheme === "dark" ? shades.dark.heroFrom : shades.light.accent;
  const onAccent = scheme === "dark" ? shades.dark.on : "#ffffff";

  return (
    <Screen
      footer={
        locked ? (
          <Button label="See your plan" onPress={() => router.push("/manage/billing")} />
        ) : dirty ? (
          <View className="flex-row gap-2">
            <Button className="flex-1" label="Discard" onPress={() => setDraft(null)} variant="outline" />
            <Button className="flex-[2]" disabled={uploading} label="Save" loading={saving} onPress={() => void save()} />
          </View>
        ) : null
      }
      header={header}
      scroll
    >
      <View className="gap-5 pt-1">
        {locked ? (
          <Card className="flex-row items-center gap-3">
            <Glyph color={colors.primary} name="lock-closed" size={20} />
            <Text className="flex-1" variant="caption">{`Inside Custom Branding comes with ${data.requiredPlan ?? "a higher plan"}${data.addonYearly ? ", or as an add-on to your plan" : ""}. You can try it here; saving needs it.`}</Text>
          </Card>
        ) : null}

        <View>
          <SectionHeader subtitle="Top of the app for you, wardens, cooks and residents" title="Preview" />
          <Card padding="p-0" className="overflow-hidden">
            <View className="flex-row items-center gap-2.5 px-4 py-3">
              <BrandLockup logoUrl={form.logoUrl} name={shownName} />
              <Glyph color={colors.foreground} name="notifications" size={22} />
            </View>
            {/* A mini Home in the chosen theme: hero block, tiles, a button, the tab bar. */}
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View className="rounded-b-3xl px-4 pb-8 pt-3" style={{ backgroundColor: hero }}>
                <Text style={{ color: "#ffffff", fontSize: 11, opacity: 0.8 }}>Collected this month</Text>
                <Text style={{ color: "#ffffff", fontSize: 22, fontWeight: "800" }}>NPR 1,24,500</Text>
              </View>
              <View className="-mt-5 mx-4 flex-row justify-around rounded-2xl border border-border bg-card p-3">
                {(["bed", "receipt", "megaphone"] as const).map((icon, index) => (
                  <View className="items-center gap-1" key={icon}>
                    <View className="size-9 items-center justify-center rounded-xl" style={{ backgroundColor: shades[scheme].soft }}>
                      <Glyph color={accent} name={icon} size={18} />
                    </View>
                    <Text variant="caption">{["Rooms", "Bills", "Notices"][index]}</Text>
                  </View>
                ))}
              </View>
              <View className="px-4 py-3">
                <View className="items-center rounded-xl py-2.5" style={{ backgroundColor: accent }}>
                  <Text style={{ color: onAccent, fontWeight: "700" }}>Collect rent</Text>
                </View>
              </View>
              <View className="flex-row justify-around border-t border-border py-2.5">
                {(["home", "people", "wallet", "person"] as const).map((icon, index) => (
                  <Glyph color={index === 0 ? accent : colors.mutedForeground} key={icon} name={icon} size={20} />
                ))}
              </View>
            </View>
          </Card>
          <Text className="mt-2 px-1" variant="caption">
            {isOurs ? `Showing ${PLATFORM_NAME}'s own name, mark and colour.` : "The app icon and the opening screen stay the same."}
          </Text>
        </View>

        <View>
          <SectionHeader title="Name" />
          <Card className="gap-3">
            <Input
              label="Hostel name"
              maxLength={40}
              onChangeText={(displayName) => setDraft({ ...form, displayName })}
              placeholder={PLATFORM_NAME}
              value={form.displayName}
            />
            {form.displayName ? (
              <Button
                label={`Use ${PLATFORM_NAME} instead`}
                onPress={() => setDraft({ ...form, displayName: "" })}
                size="sm"
                variant="ghost"
              />
            ) : null}
          </Card>
        </View>

        <View>
          <SectionHeader title="Logo" />
          <Card className="flex-row items-center gap-4">
            <View className="size-16 items-center justify-center overflow-hidden rounded-2xl border border-border bg-muted/40">
              {form.logoUrl ? (
                <Image contentFit="contain" source={{ uri: form.logoUrl }} style={{ height: 64, width: 64 }} />
              ) : (
                <Glyph color={colors.mutedForeground} name="image" size={24} />
              )}
            </View>
            <View className="flex-1 gap-2">
              <Button label={form.logoUrl ? "Change logo" : "Upload logo"} loading={uploading} onPress={() => void pickLogo()} variant="outline" />
              {form.logoUrl ? (
                <Button label="Remove logo" onPress={() => setDraft({ ...form, logoAssetId: null, logoUrl: null })} size="sm" variant="ghost" />
              ) : null}
            </View>
          </Card>
        </View>

        <View>
          <SectionHeader subtitle="The accent colour for everyone in your hostel" title="Theme" />
          <Card className="flex-row flex-wrap gap-2">
            {HOSTEL_THEMES.map((theme) => {
              const on = form.theme === theme.id;
              return (
                <Pressable
                  accessibilityLabel={theme.name}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  className={`w-[48%] flex-row items-center gap-2.5 rounded-xl border p-3 ${on ? "border-foreground" : "border-border"}`}
                  key={theme.id}
                  onPress={() => setDraft({ ...form, theme: theme.id })}
                >
                  <View className="size-6 rounded-full" style={{ backgroundColor: theme[scheme].accent }} />
                  <Text className="flex-1" numberOfLines={1} variant="caption">
                    {theme.name}
                  </Text>
                  {on ? <Glyph color={colors.foreground} name="checkmark" size={16} /> : null}
                </Pressable>
              );
            })}
          </Card>
        </View>

        {!isOurs ? (
          <Button
            label={`Go back to ${PLATFORM_NAME}'s name, logo and colour`}
            onPress={() => setDraft({ displayName: "", logoAssetId: null, logoUrl: null, theme: DEFAULT_HOSTEL_THEME })}
            variant="ghost"
          />
        ) : null}
      </View>
    </Screen>
  );
}
