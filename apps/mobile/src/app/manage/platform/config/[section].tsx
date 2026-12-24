import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { ShapeEditor } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { getSiteConfig, saveConfigSection } from "@/lib/platform-owner-api";
import { cleanShape, isRecord, type Shape } from "@/lib/shape";
import { configSection } from "@/lib/site-config-specs";
import { toastError, toastSuccess } from "@/lib/toast";

/** One Website Config section. The server replaces it whole, so the whole section is what is edited and sent. */
export default function ConfigSectionScreen() {
  const { section: key } = useLocalSearchParams<{ section: string }>();
  const section = configSection(key);
  // A section that is itself a list is edited as the one field of a record.
  const load = useCallback(async (): Promise<Shape | null> => {
    const value = (await getSiteConfig())[key];
    return value === undefined ? null : isRecord(value) ? value : { [key]: value };
  }, [key]);
  const saved = useResource(load, { cacheKey: `platform:config:${key}`, refetchOnFocus: false });
  const [draft, setDraft] = useState<Shape | null>(null);
  const [busy, setBusy] = useState(false);
  const value = draft ?? saved.data;

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const next = cleanShape(draft);
      await saveConfigSection(key, isRecord(saved.data) && Array.isArray(next[key]) && Object.keys(next).length === 1 ? next[key] : next);
      saved.setData(() => next);
      setDraft(null);
      toastSuccess("Saved", "The website shows it shortly.");
    } catch (error) {
      toastError("Not saved", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        draft ? (
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button disabled={busy} label="Revert" onPress={() => setDraft(null)} variant="outline" />
            </View>
            <View className="flex-1">
              <Button label="Save" loading={busy} onPress={() => void save()} />
            </View>
          </View>
        ) : undefined
      }
      header={<AppBar showBack title={section?.title ?? "Website config"} />}
      onRefresh={draft ? undefined : saved.refresh}
      refreshing={saved.refreshing}
      scroll
    >
      {saved.loading ? (
        <SkeletonRows rows={8} />
      ) : saved.error || !value || !section ? (
        <ErrorState message={saved.error ?? "This section could not be loaded."} onRetry={saved.reload} />
      ) : (
        <View className="pt-2">
          <ShapeEditor onChange={setDraft} spec={section.spec} value={value} />
        </View>
      )}
    </Screen>
  );
}
