import { useState } from "react";
import { View } from "react-native";

import { PendingChangeNote } from "@/components/pending-change";
import { ShapeEditor } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { getBookingSettings, saveBookingSettings } from "@/lib/platform-owner-api";
import { cleanShape, type Shape, type ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/** What a booking costs, how long everyone has, and what a cancel gives back. Saved from the owner's email. */

const SPEC: ShapeSpec = {
  blanks: { cancelSteps: { refundPercent: 0, throughDay: 1 } },
  fields: {
    enabled: { label: "Bookings are on" },
    feePercent: { hint: "% of one month's rent.", label: "Booking fee" },
    hostelSharePercent: { hint: "% of what is kept.", label: "Hostel's share" },
    paymentCheckHours: { hint: "Hours.", label: "We check a screenshot within" },
    unpaidWindowHours: { hint: "Hours.", label: "Unpaid booking closes after" },
    hostelAnswerHours: { hint: "Hours.", label: "Hostel answers within" },
    holdDays: { hint: "Days.", label: "Bed held for" },
    cancelSteps: { label: "Refund when a person cancels" },
    throughDay: { label: "Through day" },
    refundPercent: { hint: "%", label: "Refund" },
    noShowRefundPercent: { hint: "%", label: "Refund for a no-show" },
    strikeLimit: { label: "Strikes that pause a hostel" },
    strikeWindowDays: { hint: "Days.", label: "Strikes counted over" },
    hostelReminderHoursLeft: { hint: "Hours left, like 12, 4.", label: "Remind the hostel at" },
    moveInReminderHoursLeft: { hint: "Hours left on the hold, like 48, 24.", label: "Remind the person at" },
    shortStayMinMarkupPercent: { hint: "% above monthly rent ÷ 30.", label: "Short stay: daily rate at least" },
    shortStayHostelSharePercent: { hint: "% of the nights.", label: "Short stay: hostel's share" },
    shortStayMaxNights: { hint: "Nights.", label: "Short stay: longest" },
    shortStayMaxAdvanceDays: { hint: "Days ahead.", label: "Short stay: booked up to" },
  },
};

export default function BookingSettingsScreen() {
  const settings = useResource(getBookingSettings, { cacheKey: "platform:bookings:settings", refetchOnFocus: false });
  const [draft, setDraft] = useState<Shape | null>(null);
  const [busy, setBusy] = useState(false);
  const value = draft ?? settings.data?.config;

  async function save() {
    if (!value) return;
    setBusy(true);
    try {
      await saveBookingSettings(cleanShape(value));
      setDraft(null);
      settings.refresh();
      toastSuccess("Check your email", "Open the link to confirm the change.");
    } catch (error) {
      toastError("Not saved", readApiError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={draft ? <Button label="Save — confirm by email" loading={busy} onPress={() => void save()} /> : undefined}
      header={<AppBar showBack title="Booking settings" />}
      onRefresh={settings.refresh}
      refreshing={settings.refreshing}
      scroll
    >
      {settings.loading ? (
        <SkeletonRows rows={8} />
      ) : settings.error || !value ? (
        <ErrorState message={settings.error ?? "Could not load."} onRetry={settings.reload} />
      ) : (
        <View className="gap-5 pt-2">
          <PendingChangeNote change={settings.data?.pending} onCancelled={settings.refresh} />
          <ShapeEditor onChange={setDraft} spec={SPEC} value={value} />
        </View>
      )}
    </Screen>
  );
}
