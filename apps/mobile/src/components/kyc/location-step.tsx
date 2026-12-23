import { useState } from "react";
import { Pressable, View } from "react-native";

import { PinPickerModal, PinPreview } from "@/components/hostel-pin-picker";
import { useKycText } from "@/components/kyc/kyc-lang";
import { useManagedHostel } from "@/components/kyc/use-managed-hostel";
import { useKycDraft } from "@/components/manage/kyc-draft";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { Skeleton, SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useAppTheme } from "@/hooks/use-app-theme";
import { type GeocodeHit, geocodeHostelLocation, updateManagedHostel } from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { toastError } from "@/lib/toast";
import { addressFromPin, type KycAddress, savedAddress } from "@hostel/constants/kyc-address";

/**
 * One tap opens the full-screen map, already at the phone's own position; "Pin
 * here" brings it back and fills in the address, which can be corrected below.
 * A picked place is the owner's own pin (`MANUAL`), which is what stops the
 * server re-geocoding it back to the area's centre. A pin the server only
 * guessed is where the map opens, never shown as if the owner had placed it.
 */
export function LocationStep({ onSaved }: { onSaved: () => Promise<void> | void }) {
  const { colors } = useAppTheme();
  const t = useKycText();
  const hostel = useManagedHostel();
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [looking, setLooking] = useState(false);
  const [selected, setSelected] = useState<{ lat: number; lng: number } | null>(null);
  const [draft, setDraft] = useState<KycAddress | null>(null);
  const location = hostel.data?.location;
  const savedPin = location?.lat != null && location.lng != null ? { lat: location.lat, lng: location.lng } : null;
  const pin = selected ?? (location?.locationSource === "MANUAL" ? savedPin : null);
  const form = draft ?? savedAddress(location ?? {});
  const set = (patch: Partial<KycAddress>) => setDraft({ ...form, ...patch });

  const save = async () => {
    if (!pin) return true;
    if (form.area.trim().length < 2 || form.city.trim().length < 2) return false;
    setSaving(true);
    try {
      const next = await updateManagedHostel({ location: {
        address: form.address.trim() || undefined,
        area: form.area.trim(),
        city: form.city.trim(),
        province: form.province.trim() || undefined,
        lat: pin.lat, lng: pin.lng, locationSource: "MANUAL",
      } });
      hostel.setData(() => next);
      await onSaved();
      setSelected(null);
      setDraft(null);
      return true;
    } catch (error) { toastError("Not saved", readApiError(error)); return false; }
    finally { setSaving(false); }
  };
  useKycDraft({ dirty: selected !== null || draft !== null, busy: saving || looking, save });

  const place = async (next: { lat: number; lng: number; hit?: GeocodeHit }) => {
    setPicking(false);
    setSelected({ lat: next.lat, lng: next.lng });
    setLooking(true);
    const hit = next.hit?.city ? next.hit : (await geocodeHostelLocation({ lat: next.lat, lng: next.lng }).catch(() => []))[0];
    setDraft(addressFromPin(form, hit));
    setLooking(false);
  };

  if (hostel.loading) return <SkeletonCard rows={3} />;
  if (hostel.error || !location) return <ErrorState message={hostel.error ?? "Could not load map."} onRetry={hostel.reload} />;

  return <View className="gap-4">
    <Pressable
      accessibilityLabel={pin ? "Move the pin" : "Set your pin on the map"}
      accessibilityRole="button"
      className="h-64 overflow-hidden rounded-2xl border border-border active:opacity-80"
      disabled={looking}
      onPress={() => setPicking(true)}
    >
      {pin ? <PinPreview key={`${pin.lat},${pin.lng}`} pin={pin} /> : (
        <View className="flex-1 items-center justify-center gap-3 bg-brand-soft">
          <Glyph color={colors.primary} name="location" size={56} />
        </View>
      )}
      <View className="absolute bottom-3 right-3 flex-row items-center gap-1.5 rounded-full bg-primary px-4 py-2.5">
        <Glyph color={colors.primaryForeground} name="location" size={16} />
        <Text className="font-semibold text-primary-foreground" variant={null}>{t(pin ? "Move pin" : "Set your pin")}</Text>
      </View>
    </Pressable>

    {looking ? <View className="gap-3"><Skeleton height={48} /><Skeleton height={48} /></View> : pin ? <>
      <View className="flex-row gap-2">
        <View className="flex-1"><Input autoCapitalize="words" error={form.area.trim().length < 2 ? t("Type the area and city") : undefined} label={t("Area")} onChangeText={(area) => set({ area })} value={form.area} /></View>
        <View className="flex-1"><Input autoCapitalize="words" error={form.city.trim().length < 2 ? t("Type the area and city") : undefined} label={t("City")} onChangeText={(city) => set({ city })} value={form.city} /></View>
      </View>
      <Input autoCapitalize="sentences" autoComplete="street-address" label={t("Street or landmark")} onChangeText={(address) => set({ address })} value={form.address} />
    </> : null}

    <PinPickerModal
      initial={pin ?? savedPin}
      onClose={() => setPicking(false)}
      onPick={(next) => void place(next)}
      open={picking}
      placed={pin !== null}
      search={geocodeHostelLocation}
    />
  </View>;
}
