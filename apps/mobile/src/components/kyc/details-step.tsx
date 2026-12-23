import { useState } from "react";
import { Pressable, View } from "react-native";

import { useKycText } from "@/components/kyc/kyc-lang";
import { useKycDraft } from "@/components/manage/kyc-draft";
import { Glyph, type GlyphName } from "@/components/ui/glyph";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { type HostelKyc } from "@/lib/admin-api";
import { updateManagedHostel } from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { toastError } from "@/lib/toast";

const TYPES = [
  { icon: "person", label: "Boys", value: "BOYS" },
  { icon: "person", label: "Girls", value: "GIRLS" },
  { icon: "people", label: "Co-living", value: "CO_LIVING" },
] as const satisfies readonly { icon: GlyphName; label: string; value: string }[];

/** Who lives here: one tap. The address is the map step's, where the pin fills it in. */
export function DetailsStep({ data, onSaved }: { data: HostelKyc; onSaved: () => Promise<void> | void }) {
  const { colors } = useAppTheme();
  const t = useKycText();
  const saved = data.details?.hostelType ?? null;
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const value = picked ?? saved;
  const save = async () => {
    if (!picked) return true;
    setSaving(true);
    try {
      await updateManagedHostel({ hostelType: picked });
      await onSaved();
      setPicked(null);
      return true;
    } catch (error) { toastError("Not saved", readApiError(error)); return false; }
    finally { setSaving(false); }
  };
  useKycDraft({ dirty: picked !== null && picked !== saved, busy: saving, save });

  return (
    <View accessibilityRole="radiogroup" className="gap-3">
      {TYPES.map((type) => {
        const on = value === type.value;
        return (
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            className={`min-h-20 flex-row items-center gap-4 rounded-2xl border p-4 active:opacity-70 ${on ? "border-primary bg-brand-soft" : "border-border"}`}
            key={type.value}
            onPress={() => setPicked(type.value)}
          >
            <Glyph color={on ? colors.primary : colors.foreground} name={type.icon} size={28} />
            <Text className="flex-1" variant="subtitle">{t(type.label)}</Text>
            <Glyph color={on ? colors.primary : colors.mutedForeground} name={on ? "checkmark-circle" : "ellipse"} size={24} variant={on ? "solid" : "line"} />
          </Pressable>
        );
      })}
    </View>
  );
}
