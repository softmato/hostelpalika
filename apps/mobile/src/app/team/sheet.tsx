import { useState } from "react";
import { View } from "react-native";

import { Quiet, Rows, type Tint, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { Input } from "@/components/ui/input";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import type { Shape, ShapeSpec } from "@/lib/shape";
import { type Agreement, type AgreementStatus, getTrackSheet, saveTrackSheet } from "@/lib/team-desk-api";
import { toastError, toastSuccess } from "@/lib/toast";

/** The hostel registration track sheet: every agreement signed, one line each. You change only your own lines. */

const STATUS: Record<AgreementStatus, { label: string; tone: Tint }> = {
  ACTIVE: { label: "Active", tone: "success" },
  ENDED: { label: "Ended", tone: "neutral" },
  SIGNED: { label: "Signed", tone: "brand" },
};

const SPEC: ShapeSpec = {
  fields: {
    hostelName: { label: "Hostel" },
    ownerName: { label: "Owner" },
    phone: {},
    location: {},
    signedOn: { hint: "2026-12-31", label: "Signed on" },
    status: { options: (Object.keys(STATUS) as AgreementStatus[]).map((value) => ({ label: STATUS[value].label, value })) },
    notes: { multiline: true },
  },
};

/** The day in Nepal, whatever the phone's own clock zone is. */
const nepalToday = () => new Date(Date.now() + 345 * 60_000).toISOString().slice(0, 10);

const formOf = (row: Agreement | null): Shape => ({
  hostelName: row?.hostelName ?? "",
  location: row?.location ?? "",
  notes: row?.notes ?? "",
  ownerName: row?.ownerName ?? "",
  phone: row?.phone ?? "",
  signedOn: row?.signedOn.slice(0, 10) ?? nepalToday(),
  status: row?.status ?? "SIGNED",
});

export default function TrackSheetScreen() {
  const dates = useDates();
  const sheet = useResource(getTrackSheet, { cacheKey: "team:track-sheet" });
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Agreement | null>(null);
  const [editing, setEditing] = useState<{ row: Agreement | null } | null>(null);
  const needle = query.trim().toLowerCase();
  const rows = (sheet.data?.rows ?? []).filter((row) =>
    [row.hostelName, row.ownerName, row.phone, row.location, row.refCode, row.signedBy].join(" ").toLowerCase().includes(needle),
  );

  function remove(row: Agreement) {
    setOpen(null);
    openConfirm({
      confirmLabel: "Delete",
      destructive: true,
      message: `${row.refCode} is never used again.`,
      onConfirm: async () => {
        try {
          await saveTrackSheet({ removed: [row.id], rows: [] });
          toastSuccess("Line deleted");
          sheet.refresh();
        } catch (error) {
          toastError("Not deleted", readApiError(error));
        }
      },
      title: `Delete ${row.hostelName}?`,
    });
  }

  return (
    <Screen
      header={<AppBar actions={<Button icon="add" label="Add" onPress={() => setEditing({ row: null })} size="sm" variant="ghost" />} showBack title="Hostel sheet" />}
      onRefresh={sheet.refresh}
      refreshing={sheet.refreshing}
      scroll
    >
      <View className="gap-4 pt-2">
        <Input autoCorrect={false} onChangeText={setQuery} placeholder="Hostel, owner, phone or code" value={query} />
        {sheet.loading ? (
          <SkeletonRows rows={6} />
        ) : sheet.error ? (
          <ErrorState message={sheet.error} onRetry={sheet.reload} />
        ) : rows.length === 0 ? (
          <Quiet icon="clipboard" tone="neutral">
            {needle ? "No line matches." : "Nothing signed yet."}
          </Quiet>
        ) : (
          <Rows>
            {rows.map((row) => (
              <TintRow
                icon="document-text"
                key={row.id}
                onPress={() => setOpen(row)}
                subtitle={[row.refCode, row.signedBy, dates.date(row.signedOn)].filter(Boolean).join(" · ")}
                title={row.hostelName}
                tone={STATUS[row.status].tone}
                value={STATUS[row.status].label}
              />
            ))}
          </Rows>
        )}
      </View>

      <Sheet onClose={() => setOpen(null)} open={open !== null} title={open?.hostelName ?? ""}>
        {open ? (
          <View className="gap-4 pb-2">
            <View>
              <FactRow label="Code" value={open.refCode} />
              <FactRow label="Owner" value={open.ownerName || "—"} />
              <FactRow label="Phone" value={open.phone || "—"} />
              <FactRow label="Location" value={open.location || "—"} />
              <FactRow label="Signed" value={`${dates.date(open.signedOn)} · ${open.signedBy}`} />
              {open.notes ? <FactRow label="Notes" value={open.notes} /> : null}
            </View>
            {open.canEdit ? (
              <View className="flex-row gap-3">
                <View className="flex-1">
                  <Button label="Delete" onPress={() => remove(open)} variant="outline" />
                </View>
                <View className="flex-1">
                  <Button
                    icon="pencil"
                    label="Edit"
                    onPress={() => {
                      setEditing({ row: open });
                      setOpen(null);
                    }}
                  />
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>

      <RecordSheet
        key={editing?.row?.id ?? "new"}
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          await saveTrackSheet({ rows: [{ ...next, ...(editing?.row ? { id: editing.row.id } : {}) }] });
          sheet.refresh();
        }}
        open={editing !== null}
        record={formOf(editing?.row ?? null)}
        spec={SPEC}
        title={editing?.row ? "Edit line" : "New line"}
      />
    </Screen>
  );
}
