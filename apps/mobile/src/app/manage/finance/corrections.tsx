import { useMemo, useState } from "react";
import { View } from "react-native";

import { AppBar } from "@/components/ui/app-bar";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FactRow } from "@/components/ui/layout";
import { ListRow, RowDivider } from "@/components/ui/list-row";
import { Money } from "@/components/ui/money";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyCard, ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { ROLE } from "@/constants/roles";
import { useAppSelector } from "@/hooks/redux";
import { useDates } from "@/hooks/use-dates";
import { usePinReady } from "@/hooks/use-pin-ready";
import { useResource } from "@/hooks/use-resource";
import { type CorrectionRow, type Corrections, listCorrections, restoreFine, restoreInvoice } from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { billTitle } from "@/lib/desk-collect";
import { toastError, toastSuccess } from "@/lib/toast";

type Tab = "voided" | "waived";

/**
 * Voided & waived — every bill the hostel cancelled and every late fine it took
 * off, newest first, grouped by day with the heading outside the card. A row
 * opens a bottom sheet with what happened and, for the owner, the undo behind
 * their app lock PIN: it puts money back on a resident's bill.
 */
export default function CorrectionsScreen() {
  const dates = useDates();
  const isOwner = useAppSelector((state) => state.auth.account?.role) === ROLE.HOSTEL_ADMIN;
  const list = useResource<Corrections>(listCorrections, { cacheKey: "finance:corrections" });
  const [tab, setTab] = useState<Tab>("voided");
  const [open, setOpen] = useState<CorrectionRow | null>(null);
  const pinReady = usePinReady("Putting money back on a bill needs your app lock PIN.");

  const rows = useMemo(() => list.data?.[tab] ?? [], [list.data, tab]);
  // Day groups in the order the server sorted them (newest first).
  const groups = useMemo(() => {
    const out: { day: string; rows: CorrectionRow[] }[] = [];
    for (const row of rows) {
      const day = row.at ? dates.relativeDay(row.at) : "Earlier";
      const last = out[out.length - 1];
      if (last?.day === day) last.rows.push(row);
      else out.push({ day, rows: [row] });
    }
    return out;
  }, [dates, rows]);

  const header = <AppBar accent centerTitle showBack title="Voided & waived" />;
  const title = (row: CorrectionRow) => billTitle(row, dates.period);
  const voided = tab === "voided";

  const undo = (row: CorrectionRow) => {
    if (!pinReady()) return;

    openConfirm({
      confirmLabel: voided ? "Restore" : "Put back",
      message: `${row.resident.name} · ${title(row)}`,
      onConfirm: async (pin = "") => {
        try {
          await (voided ? restoreInvoice(row.id, pin) : restoreFine(row.id, pin));
          toastSuccess(voided ? "Bill restored" : "Fine back on the bill", `${row.resident.name} · ${title(row)}`);
          setOpen(null);
          list.refresh();
        } catch (caught) {
          toastError("Not saved", readApiError(caught));
        }
      },
      pin: true,
      title: voided ? "Restore this bill?" : "Put the fine back?",
    });
  };

  if (list.loading) {
    return (
      <Screen header={header} scroll>
        <SkeletonRows rows={6} />
      </Screen>
    );
  }

  if (list.error || !list.data) {
    return (
      <Screen header={header}>
        <ErrorState message={list.error ?? "This list could not be loaded."} onRetry={list.reload} />
      </Screen>
    );
  }

  return (
    <Screen header={header} onRefresh={list.refresh} refreshing={list.refreshing} scroll>
      <View className="gap-5 pt-1">
        <Segmented
          onChange={setTab}
          options={[
            { label: `Voided bills · ${list.data.voided.length}`, value: "voided" },
            { label: `Waived fines · ${list.data.waived.length}`, value: "waived" },
          ]}
          value={tab}
        />

        {groups.length === 0 ? (
          <EmptyCard
            description={voided ? "A bill you void shows here, ready to undo." : "A late fine you waive shows here, ready to undo."}
            title={voided ? "No voided bills" : "No waived fines"}
          />
        ) : null}

        {groups.map((group) => (
          <View className="gap-2" key={group.day}>
            <Text className="px-1" variant="label">{group.day}</Text>
            <Card padding="px-4 py-1">
              {group.rows.map((row, index) => (
                <View key={row.id}>
                  {index > 0 ? <RowDivider inset /> : null}
                  <ListRow
                    left={<Avatar name={row.resident.name} size="sm" />}
                    onPress={() => setOpen(row)}
                    right={row.amount === null ? <Text variant="caption">—</Text> : <Money value={row.amount} />}
                    subtitle={[title(row), voided ? row.reason : null, row.by ? `by ${row.by}` : null].filter(Boolean).join(" · ")}
                    title={row.resident.name}
                  />
                </View>
              ))}
            </Card>
          </View>
        ))}
      </View>

      <Sheet
        footer={
          open && isOwner ? (
            <Button
              icon="arrow-undo"
              label={voided ? "Restore this bill" : "Put the fine back"}
              onPress={() => undo(open)}
            />
          ) : undefined
        }
        onClose={() => setOpen(null)}
        open={open !== null}
        title={open ? `${open.resident.name} · ${title(open)}` : ""}
      >
        {open ? (
          <View className="gap-4 pb-2">
            <View className="rounded-2xl border border-border bg-card px-3 py-1">
              <FactRow label={voided ? "Bill" : "Fine taken off"} value={open.amount === null ? "Not recorded" : <Money value={open.amount} />} />
              {voided && open.reason ? (
                <>
                  <RowDivider />
                  <FactRow label="Reason" value={open.reason} />
                </>
              ) : null}
              {!voided ? (
                <>
                  <RowDivider />
                  <FactRow label="Bill now" value={<Money value={open.totalAmount} />} />
                </>
              ) : null}
              <RowDivider />
              <FactRow label="When" value={open.at ? dates.dateTime(open.at) : "—"} />
              {open.by ? (
                <>
                  <RowDivider />
                  <FactRow label="By" value={open.by} />
                </>
              ) : null}
              {open.resident.roomNumber ? (
                <>
                  <RowDivider />
                  <FactRow label="Room" value={open.resident.roomNumber} />
                </>
              ) : null}
            </View>

            {isOwner ? (
              <Text variant="caption">
                {voided
                  ? "The bill is owed again and the resident is told."
                  : "The fine comes back as if never waived, keeps growing, and the resident is told."}
              </Text>
            ) : (
              <Text variant="caption">Only the owner can undo this.</Text>
            )}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}
