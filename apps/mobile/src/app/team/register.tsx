import AsyncStorage from "@react-native-async-storage/async-storage";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { PinPickerModal, PinPreview } from "@/components/hostel-pin-picker";
import { ShapeEditor } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Select } from "@/components/ui/select";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useResource } from "@/hooks/use-resource";
import type { GeocodeHit } from "@/lib/admin-manage-api";
import { readApiError, readApiErrorCode } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { FACILITY_OPTIONS, HOSTEL_TYPES, ROOM_TYPE_OPTIONS, RULES_TEMPLATES } from "@/lib/hostel-registration";
import { listCatalogPlans } from "@/lib/platform-admin-api";
import { uploadPublicFile } from "@/lib/public-uploads";
import { invalidateQuery } from "@/lib/query-cache";
import type { Shape, ShapeSpec } from "@/lib/shape";
import { checkOwnerEmail, geocodeForTeam, getSetupFee, registerHostel } from "@/lib/team-desk-api";
import { blankForm, firstProblem, type RegisterForm, registerPayload, STEPS } from "@/lib/team-register";
import { toastError, toastSuccess } from "@/lib/toast";
import { addressFromPin } from "@hostel/constants/kyc-address";

/**
 * An agent files a hostel with its owner beside them, and it publishes at once
 * (web `team-register-hostel-page`). What needs the hostel to exist first —
 * papers, the weekly menu, the payout account — is filled in Hostel KYC, by the
 * owner or later. Money here is the setup fee taken in cash: an online payment
 * for a plan is made on the website, because Google Play does not allow it in
 * the app.
 */

const DRAFT_KEY = "hostelpalika.team-registration-draft";

const OWNER_SPEC: ShapeSpec = {
  fields: {
    ownerName: { label: "Owner's name" },
    phone: { label: "Phone" },
    alternatePhone: { hint: "Optional.", label: "Second phone" },
    email: { hint: "Their login and receipts go here." },
    hostelName: { label: "Hostel name" },
    hostelType: { label: "Who stays here", options: HOSTEL_TYPES },
    description: { hint: "Optional.", multiline: true },
  },
};

const ROOMS_SPEC: ShapeSpec = {
  blanks: { rooms: { bedsPerRoom: 1, monthlyRent: 0, rooms: 1, roomType: "", vacantBeds: 0 } },
  fields: {
    rooms: { label: "Room types" },
    roomType: { label: "Type", options: ROOM_TYPE_OPTIONS.map((value) => ({ label: value, value })) },
    "rooms.rooms": { label: "Number of rooms" },
    bedsPerRoom: { label: "Beds in each" },
    vacantBeds: { label: "Free beds now" },
    monthlyRent: { hint: "Residents are billed from it.", label: "Monthly rent (Rs)" },
    admissionFee: { label: "Admission fee (Rs)" },
    securityDeposit: { label: "Deposit (Rs)" },
    formFee: { label: "Form fee (Rs)" },
    referralDiscount: { label: "Off the admission fee when referred (Rs)" },
  },
};

const pickKeys = (form: RegisterForm, keys: (keyof RegisterForm)[]): Shape => Object.fromEntries(keys.map((key) => [key, form[key]]));

export default function TeamRegisterScreen() {
  const [form, setForm] = useState<RegisterForm>(blankForm);
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState(0);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const plans = useResource(listCatalogPlans, { cacheKey: "catalog:plans" });
  const fee = useResource(getSetupFee, { cacheKey: "team:setup-fee" });
  const set = (patch: Partial<RegisterForm>) => setForm((current) => ({ ...current, ...patch }));

  // A form filled in a corridor outlives the app being closed.
  useEffect(() => {
    void AsyncStorage.getItem(DRAFT_KEY)
      .then((saved) => {
        if (saved) setForm({ ...blankForm, ...(JSON.parse(saved) as Partial<RegisterForm>) });
      })
      .catch(() => undefined)
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (ready) void AsyncStorage.setItem(DRAFT_KEY, JSON.stringify(form)).catch(() => undefined);
  }, [form, ready]);

  // The email becomes a login, so one in use is refused while it is still on screen.
  const email = useDebouncedValue(form.email.trim(), 500);
  const [emailUsed, setEmailUsed] = useState<{ email: string; message: string } | null>(null);
  useEffect(() => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return;
    let live = true;
    void checkOwnerEmail(email)
      .then(({ status, usedBy }) => {
        if (!live) return;
        const message =
          status === "HOSTEL"
            ? `Already used by “${usedBy ?? "another hostel"}”. Use a different email.`
            : status === "OTHER_ROLE"
              ? "This email belongs to a resident or staff account. Use a different email."
              : "";
        setEmailUsed(message ? { email, message } : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [email]);
  const emailProblem = emailUsed?.email === form.email.trim() ? emailUsed.message : null;

  const maxFee = fee.data?.setupFee ?? 0;
  const amount = form.amount ?? maxFee;
  const plan = plans.data?.find((row) => row.id === form.planId) ?? null;
  const problem = (step === 0 ? emailProblem : null) ?? firstProblem(step, form, { amount, maxFee });

  async function place(next: { hit?: GeocodeHit; lat: number; lng: number }) {
    setPicking(false);
    set({ pin: { lat: next.lat, lng: next.lng } });
    const hit = next.hit?.city ? next.hit : (await geocodeForTeam({ lat: next.lat, lng: next.lng }).catch(() => []))[0];
    if (!hit) return;
    setForm((current) => {
      const { address, area, city, province } = current;
      return { ...current, ...addressFromPin({ address, area, city, province }, hit) };
    });
  }

  async function addPhotos(kind: "EXTERIOR" | "INTERIOR" | "ROOM", label: string, roomType?: string) {
    const picked = await ImagePicker.launchImageLibraryAsync({ allowsMultipleSelection: true, mediaTypes: ["images"], quality: 0.8, selectionLimit: 6 });
    if (picked.canceled) return;
    setBusy(label);
    try {
      for (const asset of picked.assets) {
        const { url } = await uploadPublicFile(asset, { label, visibility: "public" });
        setForm((current) => ({ ...current, photos: [...current.photos, { kind, roomType, url }] }));
      }
    } catch (error) {
      toastError("Photo not added", readApiError(error, error instanceof Error ? error.message : undefined));
    } finally {
      setBusy(null);
    }
  }

  async function publish(second = false) {
    setBusy("publish");
    try {
      const hostel = await registerHostel({ ...registerPayload(form, amount), ...(second ? { confirmSecondHostel: true } : {}) });
      await AsyncStorage.removeItem(DRAFT_KEY).catch(() => undefined);
      invalidateQuery("team:");
      toastSuccess("Hostel is live", form.hostelName.trim());
      // Straight on to the people already living there, while the owner is still at the counter.
      router.replace(`/manage/existing-residents?team=${hostel.id}` as never);
    } catch (error) {
      setBusy(null);
      if (readApiErrorCode(error) === "OWNER_ALREADY_HAS_HOSTEL") {
        openConfirm({
          confirmLabel: "Yes, another building",
          message: readApiError(error),
          onConfirm: () => publish(true),
          title: "A second hostel for this owner?",
        });
        return;
      }
      toastError("Not registered", readApiError(error));
    }
  }

  const last = step === STEPS.length - 1;
  const roomTypes = [...new Set(form.rooms.map((room) => room.roomType).filter(Boolean))];

  return (
    <Screen
      footer={
        <View className="gap-2">
          {problem ? <Text className="text-center text-sm text-muted-foreground">{problem}</Text> : null}
          <View className="flex-row gap-3">
            {step > 0 ? (
              <View className="flex-1">
                <Button disabled={busy !== null} label="Back" onPress={() => setStep(step - 1)} variant="outline" />
              </View>
            ) : null}
            <View className="flex-1">
              <Button
                disabled={problem !== null || (busy !== null && busy !== "publish")}
                label={last ? "Publish" : "Next"}
                loading={busy === "publish"}
                onPress={() =>
                  last
                    ? openConfirm({
                        confirmLabel: "Publish",
                        message: `${formatMoney(amount)} in cash is recorded as collected by you.`,
                        onConfirm: () => publish(),
                        title: `Publish ${form.hostelName.trim()}?`,
                      })
                    : setStep(step + 1)
                }
              />
            </View>
          </View>
        </View>
      }
      header={<AppBar showBack subtitle={`${step + 1} of ${STEPS.length}`} title={STEPS[step]!} />}
      scroll
    >
      {!ready ? (
        <SkeletonRows rows={6} />
      ) : (
        <View className="gap-5 pt-2">
          {step === 0 ? (
            <ShapeEditor
              onChange={(next) => set(next as Partial<RegisterForm>)}
              spec={OWNER_SPEC}
              value={pickKeys(form, ["ownerName", "phone", "alternatePhone", "email", "hostelName", "hostelType", "description"])}
            />
          ) : null}

          {step === 1 ? (
            <>
              <Pressable
                accessibilityLabel={form.pin ? "Move the pin" : "Set the pin on the map"}
                accessibilityRole="button"
                className="h-56 items-center justify-center overflow-hidden rounded-2xl border border-border bg-brand-soft active:opacity-80"
                onPress={() => setPicking(true)}
              >
                {form.pin ? (
                  <View className="h-full w-full">
                    <PinPreview key={`${form.pin.lat},${form.pin.lng}`} pin={form.pin} />
                  </View>
                ) : (
                  <Text className="font-semibold text-primary">Set the pin</Text>
                )}
              </Pressable>
              <View className="flex-row gap-3">
                <View className="flex-1">
                  <Input autoCapitalize="words" label="Area" onChangeText={(area) => set({ area })} value={form.area} />
                </View>
                <View className="flex-1">
                  <Input autoCapitalize="words" label="City" onChangeText={(city) => set({ city })} value={form.city} />
                </View>
              </View>
              <Input label="Street or landmark" onChangeText={(address) => set({ address })} optional value={form.address} />
            </>
          ) : null}

          {step === 2 ? (
            <ShapeEditor
              onChange={(next) => set(next as Partial<RegisterForm>)}
              spec={ROOMS_SPEC}
              value={pickKeys(form, ["rooms", "admissionFee", "securityDeposit", "formFee", "referralDiscount"])}
            />
          ) : null}

          {step === 3 ? (
            <>
              <ChoiceChips
                label="Facilities"
                onToggle={(value) =>
                  set({ facilities: form.facilities.includes(value) ? form.facilities.filter((item) => item !== value) : [...form.facilities, value] })
                }
                options={FACILITY_OPTIONS.map((value) => ({ label: value, value: value as string }))}
                value={form.facilities}
              />
              <Select
                label="House rules"
                onChange={(rules) => set({ rules })}
                options={RULES_TEMPLATES.map((row) => ({ hint: row.summary, label: row.name, value: row.id }))}
                placeholder="Pick a set. The owner can edit it."
                value={form.rules}
              />
              <View className="gap-3">
                <Text variant="label">Photos</Text>
                {form.photos.length ? (
                  <View className="flex-row flex-wrap gap-2">
                    {form.photos.map((photo, index) => (
                      <Pressable
                        accessibilityLabel={`Remove photo ${index + 1}`}
                        accessibilityRole="button"
                        key={photo.url}
                        onPress={() => set({ photos: form.photos.filter((item) => item.url !== photo.url) })}
                      >
                        <Image contentFit="cover" source={{ uri: photo.url }} style={{ borderRadius: 12, height: 72, width: 96 }} />
                        <Text className="text-xs" variant="muted">
                          {`${photo.kind === "ROOM" ? photo.roomType : photo.kind === "EXTERIOR" ? "Outside" : "Inside"}  ×`}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <View className="flex-row flex-wrap gap-2">
                  <Button icon="camera" label="Outside" loading={busy === "Outside"} onPress={() => void addPhotos("EXTERIOR", "Outside")} size="sm" variant="outline" />
                  <Button icon="camera" label="Inside" loading={busy === "Inside"} onPress={() => void addPhotos("INTERIOR", "Inside")} size="sm" variant="outline" />
                  {roomTypes.map((type) => (
                    <Button icon="bed" key={type} label={type} loading={busy === type} onPress={() => void addPhotos("ROOM", type, type)} size="sm" variant="outline" />
                  ))}
                </View>
              </View>
            </>
          ) : null}

          {last ? (
            <>
              <Select
                hint={fee.data ? `Nothing is paid for the plan today: ${fee.data.trialDays} free days first.` : undefined}
                label="Plan"
                onChange={(planId) => set({ planId })}
                options={(plans.data ?? []).map((row) => ({ hint: `${formatMoney(row.monthly)} a month`, label: row.name, value: row.id }))}
                value={form.planId}
              />
              <Select
                label="Billed"
                onChange={(cycle) => set({ cycle: cycle as RegisterForm["cycle"] })}
                options={[
                  { label: "Every month", value: "monthly" },
                  { label: "Every 6 months", value: "halfYearly" },
                  { label: "Every year", value: "annual" },
                ]}
                value={form.cycle}
              />
              <Input
                hint={maxFee ? `1 to ${formatMoney(maxFee)}. Never more.` : undefined}
                keyboardType="number-pad"
                label="Setup fee taken in cash (Rs)"
                onChangeText={(text) => set({ amount: Number(text.replace(/\D/g, "")) || 0 })}
                value={String(amount || "")}
              />
              <Input label="Receipt or note" onChangeText={(reference) => set({ reference })} optional value={form.reference} />
              <View>
                <FactRow label="Owner" value={`${form.ownerName.trim()} · ${form.phone.trim()}`} />
                <FactRow label="Hostel" value={form.hostelName.trim()} />
                <FactRow label="Place" value={[form.area.trim(), form.city.trim()].filter(Boolean).join(", ")} />
                <FactRow label="Beds" value={String(form.rooms.reduce((sum, room) => sum + room.rooms * room.bedsPerRoom, 0))} />
                <FactRow label="Plan" value={plan?.name ?? "—"} />
              </View>
            </>
          ) : null}
        </View>
      )}

      <PinPickerModal
        initial={form.pin}
        onClose={() => setPicking(false)}
        onPick={(next) => void place(next)}
        open={picking}
        placed={form.pin !== null}
        search={geocodeForTeam}
      />
    </Screen>
  );
}
