import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { type Branding, type BrandingSettings, getBrandingSettings, saveBranding } from "@/lib/branding-api";
import { prepareEvidenceForUpload } from "@/lib/evidence-image";
import { toastError, toastSuccess } from "@/lib/toast";
import { uploadAsset } from "@/lib/uploads";

/**
 * Settings → Branding: the hostel's name and logo at the top of the app, the
 * portal and receipts. Every plan sees it; below the plan that includes it the
 * form is locked and points to the plan screen. The app icon, the splash and the
 * colours stay the same for every hostel.
 */
export default function BrandingScreen() {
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
      const saved = await saveBranding({ displayName: form.displayName.trim(), logoAssetId: form.logoAssetId });
      settings.setData((current) => (current ? { ...current, ...saved } : current));
      setDraft(null);
      toastSuccess("Branding saved");
    } catch (error) {
      toastError("Could not save", readApiError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen
      footer={
        locked ? (
          <Button label={`Get ${data.requiredPlan ?? "a higher plan"}`} onPress={() => router.push("/manage/billing")} />
        ) : (
          <Button disabled={uploading} label="Save" loading={saving} onPress={() => void save()} />
        )
      }
      header={header}
    >
      {locked ? (
        <Card className="mb-3">
          <Text variant="caption">{`Comes with ${data.requiredPlan ?? "a higher plan"}.`}</Text>
        </Card>
      ) : null}
      <View className="gap-3" pointerEvents={locked ? "none" : "auto"} style={locked ? { opacity: 0.55 } : undefined}>
        <Input
          editable={!locked}
          hint="Shown at the top of the app, the portal and receipts."
          label="Display name"
          maxLength={40}
          onChangeText={(displayName) => setDraft({ ...form, displayName })}
          value={form.displayName}
        />
        <Card className="flex-row items-center gap-3">
          <View className="size-14 items-center justify-center overflow-hidden rounded-xl border border-border">
            {form.logoUrl ? <Image contentFit="contain" source={{ uri: form.logoUrl }} style={{ height: 56, width: 56 }} /> : null}
          </View>
          <View className="flex-1 flex-row gap-2">
            <Button label={form.logoUrl ? "Change logo" : "Upload logo"} loading={uploading} onPress={() => void pickLogo()} variant="outline" />
            {form.logoUrl ? (
              <Button label="Remove" onPress={() => setDraft({ ...form, logoAssetId: null, logoUrl: null })} variant="ghost" />
            ) : null}
          </View>
        </Card>
      </View>
    </Screen>
  );
}
