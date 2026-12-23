import { useState } from "react";
import { View } from "react-native";

import { Section } from "@/components/platform-ui";
import { PendingChangeNote } from "@/components/pending-change";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import { getOperations, saveOperations } from "@/lib/platform-owner-api";
import { isRecord, labelOf, type Shape, type ShapeSpec } from "@/lib/shape";
import { toastSuccess } from "@/lib/toast";

/**
 * Platform settings: how trials, payments, complaints and attendance behave,
 * the QR a field agent holds up, and the least each repair trade charges (web
 * Settings › Operations). Facts first; Edit opens one group at a time.
 */

type Group = { fields: Record<string, { hint?: string; label: string; upload?: "image" }>; title: string };

const GROUPS: Group[] = [
  {
    fields: {
      trialDays: { hint: "For new hostels. Running trials keep theirs.", label: "Free trial (days)" },
      subscriptionDueGraceDays: { hint: "Once an invoice is raised.", label: "Days to pay a plan" },
      paymentReminderDaysBefore: { hint: "How early a due payment is emailed.", label: "Payment reminder (days before)" },
      receiptNumberPrefix: { hint: "Leads every receipt number.", label: "Receipt prefix" },
      qrActivationExpiryDays: { label: "Activation code lasts (days)" },
      complaintSlaHours: { label: "Complaint answered within (hours)" },
      foodReadyCooldownMinutes: { hint: "Limits a shared cook login.", label: "Food-ready again after (minutes)" },
      leaveHoldMinDays: { label: "Leaving hostel held, shortest (days)" },
      leaveHoldMaxDays: { label: "Leaving hostel held, longest (days)" },
    },
    title: "Platform",
  },
  {
    fields: {
      maxInsideZoneRadiusMeters: { label: "Inside radius, most (m)" },
      maxNearbyZoneRadiusMeters: { label: "Nearby radius, most (m)" },
      maxAttendanceRetentionDays: { label: "Attendance kept, most (days)" },
    },
    title: "Limits for hostels",
  },
  {
    fields: {
      sendPaymentEmails: { label: "Payment emails" },
      sendNoticeEmails: { label: "Notice emails" },
      sendComplaintEmails: { label: "Complaint emails" },
    },
    title: "Emails",
  },
  {
    fields: {
      collectionQrUrl: { hint: "Changes only from the link we email you.", label: "Field collection QR", upload: "image" },
      collectionQrLabel: { hint: "Read out while they scan.", label: "Name on the QR" },
    },
    title: "Collection QR",
  },
];

const read = (value: unknown) => (typeof value === "boolean" ? (value ? "On" : "Off") : value === "" || value == null ? "—" : String(value));

export default function OperationsScreen() {
  const settings = useResource(getOperations, { cacheKey: "platform:operations" });
  const config = settings.data?.config;
  const [editing, setEditing] = useState<{ record: Shape; spec: ShapeSpec; title: string; wrap?: string } | null>(null);
  const charges = isRecord(config?.maintenanceMinimumCharges) ? config.maintenanceMinimumCharges : {};

  return (
    <Screen header={<AppBar showBack title="Platform settings" />} onRefresh={settings.refresh} refreshing={settings.refreshing} scroll>
      {settings.loading ? (
        <SkeletonRows rows={8} />
      ) : settings.error || !config ? (
        <ErrorState message={settings.error ?? "Could not load."} onRetry={settings.reload} />
      ) : (
        <View className="gap-6 pt-2">
          <PendingChangeNote change={settings.data?.pendingQrChange} onCancelled={settings.refresh} />
          {GROUPS.map((group) => (
            <Section
              action={
                <Button
                  label="Edit"
                  onPress={() =>
                    setEditing({
                      record: Object.fromEntries(Object.keys(group.fields).map((key) => [key, config[key] ?? ""])),
                      spec: { fields: group.fields },
                      title: group.title,
                    })
                  }
                  size="sm"
                  variant="ghost"
                />
              }
              key={group.title}
              title={group.title}
            >
              {Object.entries(group.fields).map(([key, field]) => (
                <FactRow key={key} label={field.label} value={field.upload ? (config[key] ? "Set" : "Not set") : read(config[key])} />
              ))}
            </Section>
          ))}
          <Section
            action={
              <Button
                label="Edit"
                onPress={() => setEditing({ record: charges, spec: {}, title: "Call-out charges (Rs)", wrap: "maintenanceMinimumCharges" })}
                size="sm"
                variant="ghost"
              />
            }
            title="Call-out charges"
          >
            {Object.entries(charges).map(([trade, amount]) => (
              <FactRow key={trade} label={labelOf(trade)} value={formatMoney(Number(amount))} />
            ))}
          </Section>
        </View>
      )}

      <RecordSheet
        key={editing?.title}
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          const saved = await saveOperations(editing?.wrap ? { [editing.wrap]: next } : next);
          settings.refresh();
          toastSuccess(saved.pendingQrChange && "collectionQrUrl" in next ? "Check your email to confirm the QR" : "Saved");
        }}
        open={editing !== null}
        record={editing?.record ?? {}}
        spec={editing?.spec ?? {}}
        title={editing?.title ?? ""}
      />
    </Screen>
  );
}
