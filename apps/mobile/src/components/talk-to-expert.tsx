import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { NEPAL_COLLEGES } from "@hostel/constants/nepal-colleges";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { useAppSelector } from "@/hooks/redux";
import { api } from "@/lib/api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { getIdentity } from "@/lib/identity-api";
import { toastError, toastSuccess } from "@/lib/toast";

const ENVIRONMENTS = ["Quiet & studious", "Social & lively", "Family-friendly", "No strong preference"].map(
  (value) => ({ label: value, value }),
);
const COLLEGES = NEPAL_COLLEGES.map(({ name }) => ({ label: name, value: name }));

type Form = {
  budgetRange: string;
  email: string;
  environment: string | null;
  fullName: string;
  likedSpots: string;
  phone: string;
  preferredCollege: string | null;
};

/**
 * "Talk to an expert" — a person calls back and helps choose. The web's
 * `talk-to-expert.tsx`, with the same two gates in the same order: signed in,
 * then a saved resident ID, so the caller already has a name and a number.
 */
export function TalkToExpert() {
  const signedIn = useAppSelector((state) => Boolean(state.auth.account));
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setForm((now) => (now ? { ...now, ...patch } : now));

  async function open() {
    if (!signedIn) {
      openConfirm({
        confirmLabel: "Sign in",
        message: "So our team knows who to call back.",
        onConfirm: () => router.push("/(auth)/login"),
        title: "Sign in first",
      });
      return;
    }

    setBusy(true);
    try {
      const { identity, profile } = await getIdentity();

      if (!identity.hasProfile || !profile) {
        openConfirm({
          confirmLabel: "Make my ID card",
          message: "Save your details once, then ask again.",
          onConfirm: () => router.push("/id-card"),
          title: "One thing first",
        });
        return;
      }

      setForm({
        budgetRange: profile.budgetRange ?? "",
        email: profile.primaryEmail ?? "",
        environment: null,
        fullName: profile.fullName,
        likedSpots: "",
        phone: profile.primaryPhone,
        preferredCollege: null,
      });
    } catch (error) {
      toastError("Could not open it", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!form) return;
    setBusy(true);
    try {
      await api.post("/users/expert-consultation-requests", {
        budgetRange: form.budgetRange.trim() || undefined,
        email: form.email.trim() || undefined,
        environment: form.environment ?? undefined,
        fullName: form.fullName.trim(),
        likedSpots: form.likedSpots.trim() || undefined,
        phone: form.phone.trim(),
        preferredCollege: form.preferredCollege ?? undefined,
      });
      setForm(null);
      toastSuccess("Request sent", "We will call you soon.");
    } catch (error) {
      toastError("Could not send it", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button icon="call" label="Talk to an expert" loading={busy && !form} onPress={() => void open()} variant="outline" />
      <Sheet
        footer={
          <Button
            disabled={!form?.fullName.trim() || !form.phone.trim()}
            label="Request a call back"
            loading={busy}
            onPress={() => void send()}
          />
        }
        onClose={() => setForm(null)}
        open={form !== null}
        title="Talk to an expert"
      >
        <View className="gap-4 pb-2">
          <Input label="Name" onChangeText={(fullName) => set({ fullName })} value={form?.fullName ?? ""} />
          <Input
            keyboardType="phone-pad"
            label="Phone"
            onChangeText={(phone) => set({ phone })}
            value={form?.phone ?? ""}
          />
          <Input
            label="Monthly budget"
            onChangeText={(budgetRange) => set({ budgetRange })}
            placeholder="8000-12000"
            value={form?.budgetRange ?? ""}
          />
          <Select
            label="College"
            onChange={(preferredCollege) => set({ preferredCollege })}
            options={COLLEGES}
            placeholder="Not sure yet"
            searchable
            value={form?.preferredCollege ?? null}
          />
          <ChoiceChips
            columns={2}
            label="What kind of place?"
            onToggle={(environment) => set({ environment: form?.environment === environment ? null : environment })}
            options={ENVIRONMENTS}
            value={form?.environment}
          />
          <Input
            label="Hostels or areas you already like (optional)"
            maxLength={500}
            multiline
            onChangeText={(likedSpots) => set({ likedSpots })}
            style={{ minHeight: 72 }}
            value={form?.likedSpots ?? ""}
          />
        </View>
      </Sheet>
    </>
  );
}
