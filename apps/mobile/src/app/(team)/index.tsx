import { router } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";

import { NotificationBell } from "@/components/notification-bell";
import { Figures, Quiet, Rows, Section, TintRow } from "@/components/platform-ui";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { formatMoney } from "@/lib/format";
import { getDeskSummary, listRegistrations, type Registration } from "@/lib/team-desk-api";

/** My desk — every hostel this agent registered and what it still owes; tap one to call or fill its residents. */
export default function TeamDeskScreen() {
  const dates = useDates();
  const list = useResource(listRegistrations, { cacheKey: "team:hostels" });
  const summary = useResource(getDeskSummary, { cacheKey: "team:summary" });
  const [show, setShow] = useState<"ALL" | "OWES" | "PAID">("ALL");
  const [open, setOpen] = useState<Registration | null>(null);
  const [now] = useState(() => Date.now());
  const rows = (list.data ?? []).filter((row) => show === "ALL" || (show === "OWES" ? row.outstanding > 0 : row.outstanding <= 0));

  return (
    <Screen
      header={<AppBar accent actions={<NotificationBell tone="onAccent" />} large title="My desk" />}
      insideTabs
      onRefresh={() => {
        list.refresh();
        summary.refresh();
      }}
      refreshing={list.refreshing}
      scroll
    >
      <View className="gap-6 pt-5">
        <Figures
          items={[
            { label: "Registered", loading: summary.loading, value: summary.data?.hostelsRegistered },
            { label: "Cash in hand", loading: summary.loading, value: summary.data ? formatMoney(summary.data.cashCollected) : undefined },
            {
              label: "Outstanding",
              loading: summary.loading,
              tone: summary.data?.outstanding ? "warning" : undefined,
              value: summary.data ? formatMoney(summary.data.outstanding) : undefined,
            },
          ]}
        />
        <Button icon="add" label="Register a hostel" onPress={() => router.push("/team/register" as never)} />

        <Section count={rows.length} title="Hostels">
          <Segmented
            onChange={setShow}
            options={[
              { label: "All", value: "ALL" },
              { label: "Still owes", value: "OWES" },
              { label: "Paid up", value: "PAID" },
            ]}
            value={show}
          />
          {list.loading ? (
            <SkeletonRows rows={5} />
          ) : list.error ? (
            <ErrorState message={list.error} onRetry={list.reload} />
          ) : rows.length === 0 ? (
            <Quiet icon="hostel" tone="neutral">
              {list.data?.length ? "None here." : "No hostel registered yet."}
            </Quiet>
          ) : (
            <Rows>
              {rows.map((row) => (
                <TintRow
                  icon="hostel"
                  key={row.hostelId}
                  onPress={() => setOpen(row)}
                  subtitle={[row.area, row.planName, row.registeredAt ? dates.date(row.registeredAt) : null].filter(Boolean).join(" · ")}
                  title={row.hostelName}
                  tone={row.subscriptionStatus === "PAST_DUE" ? "danger" : row.outstanding > 0 ? "warning" : "success"}
                  value={row.outstanding > 0 ? `${formatMoney(row.outstanding)} due` : "Paid"}
                />
              ))}
            </Rows>
          )}
        </Section>
      </View>

      <Sheet onClose={() => setOpen(null)} open={open !== null} title={open?.hostelName ?? ""}>
        {open ? (
          <View className="gap-4 pb-2">
            <View>
              <FactRow label="Place" value={[open.area, open.city].filter(Boolean).join(", ")} />
              <FactRow
                label="Plan"
                value={`${open.planName || "No plan"} · ${open.freeUntil && Date.parse(open.freeUntil) >= now ? `free until ${dates.date(open.freeUntil)}` : formatMoney(open.price)}`}
              />
              <FactRow label="Paid" value={formatMoney(open.paid)} />
              {open.outstanding > 0 ? (
                <FactRow label="Due" value={`${formatMoney(open.outstanding)}${open.dueBy ? ` by ${dates.date(open.dueBy)}` : ""}`} />
              ) : null}
              {open.setupFee ? (
                <FactRow
                  label="Setup fee"
                  value={`${formatMoney(open.setupFee.amount)}${open.setupFee.collected < open.setupFee.amount ? " · not confirmed" : ""}`}
                />
              ) : null}
            </View>
            <View className="flex-row gap-3">
              {open.ownerPhone ? (
                <View className="flex-1">
                  <Button icon="call" label="Call owner" onPress={() => void Linking.openURL(`tel:${open.ownerPhone}`)} variant="outline" />
                </View>
              ) : null}
              <View className="flex-1">
                <Button
                  icon="people"
                  label="Residents"
                  onPress={() => {
                    setOpen(null);
                    router.push(`/manage/existing-residents?team=${open.hostelId}` as never);
                  }}
                />
              </View>
            </View>
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
