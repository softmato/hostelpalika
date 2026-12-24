import { useCallback, useState } from "react";
import { View } from "react-native";

import { Figures, Quiet, Rows, type Tint, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { statusLabel } from "@/lib/platform-admin-api";
import {
  type Award,
  type AwardStatus,
  deletePerk,
  getOfferOverview,
  giveOffer,
  type OfferOverview,
  type Perk,
  savePerk,
  updateAward,
} from "@/lib/platform-owner-api";
import type { Shape, ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * The Resident Offer Program: who has certified receipts this quarter, the
 * offers given, and the perks to give (web `platform-offer-program-page`).
 */

const TONE: Record<AwardStatus, Tint> = { APPLIED: "success", AWARDED: "warning", CANCELLED: "neutral", DELIVERED: "success" };

const SPEC: ShapeSpec = {
  fields: {
    title: { hint: "Next month 50% off" },
    kind: {
      options: [
        { label: "Fee off", value: "FEE_OFF" },
        { label: "Gift", value: "GIFT" },
      ],
    },
    percentOff: { label: "Percent off", showIf: (row) => row.kind === "FEE_OFF" },
    giftValue: { label: "Worth (Rs)", nullable: "Not set", showIf: (row) => row.kind === "GIFT" },
    partner: { hint: "Empty means HostelPalika.", label: "Given by" },
    description: { multiline: true },
    imageUrl: { label: "Image", upload: "image" },
    sortOrder: { hint: "Lower first.", label: "Order" },
  },
};

const BLANK: Shape = { description: "", giftValue: null, imageUrl: "", kind: "FEE_OFF", partner: "", percentOff: 10, sortOrder: 0, title: "" };

const terms = (perk: { kind: string; percentOff: number | null }) => (perk.kind === "FEE_OFF" ? `${perk.percentOff}% off next monthly fee` : "Gift");

const payloadOf = ({ giftValue, percentOff, ...rest }: Shape): Shape =>
  rest.kind === "FEE_OFF" ? { ...rest, percentOff } : { ...rest, giftValue, percentOff: null };

type Eligible = OfferOverview["eligible"][number];

export default function OfferProgramScreen() {
  const [quarter, setQuarter] = useState<string | null>(null);
  const [tab, setTab] = useState<"awards" | "eligible" | "perks">("eligible");
  const load = useCallback(() => getOfferOverview(quarter), [quarter]);
  const overview = useResource(load, { cacheKey: `platform:offer-program:${quarter ?? "now"}` });
  const data = overview.data;
  const [giving, setGiving] = useState<Eligible | null>(null);
  const [award, setAward] = useState<Award | null>(null);
  const [perk, setPerk] = useState<Perk | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; record: Shape } | null>(null);
  const live = data?.perks.filter((row) => row.isActive) ?? [];

  async function run(work: () => Promise<unknown>, done: string) {
    setAward(null);
    setGiving(null);
    setPerk(null);
    try {
      await work();
      toastSuccess(done);
      overview.refresh();
    } catch (error) {
      toastError("Not saved", readApiError(error));
    }
  }

  function give(row: Eligible, choice: Perk) {
    setGiving(null);
    openConfirm({
      confirmLabel: "Give offer",
      message: choice.kind === "FEE_OFF" ? "It comes off their open monthly bill. HostelPalika owes the hostel." : "The resident is told.",
      onConfirm: () => run(() => giveOffer({ perkId: choice.id, quarter: data!.quarter.key, residentId: row.residentId }), "Offer given"),
      title: `Give “${choice.title}” to ${row.residentName}?`,
    });
  }

  return (
    <Screen
      header={
        <AppBar
          actions={
            <Button
              icon="add"
              label="Perk"
              onPress={() => {
                setTab("perks");
                setEditing({ id: null, record: BLANK });
              }}
              size="sm"
              variant="ghost"
            />
          }
          showBack
          title="Offer program"
        />
      }
      onRefresh={overview.refresh}
      refreshing={overview.refreshing}
      scroll
    >
      {overview.loading ? (
        <SkeletonRows rows={6} />
      ) : overview.error || !data ? (
        <ErrorState message={overview.error ?? "Could not load."} onRetry={overview.reload} />
      ) : (
        <View className="gap-5 pt-2">
          <View className="flex-row items-center justify-between">
            <IconButton label="Previous quarter" name="chevron-back" onPress={() => setQuarter(data.quarter.previous)} />
            <Text variant="subtitle">{data.quarter.label}</Text>
            {data.quarter.next ? (
              <IconButton label="Next quarter" name="chevron-forward" onPress={() => setQuarter(data.quarter.next)} />
            ) : (
              <View className="h-11 w-11" />
            )}
          </View>
          <Figures
            items={[
              { label: "Certified", value: data.eligible.length },
              { label: "Offers given", tone: "success", value: data.awards.length },
              { label: "We owe hostels", tone: data.owedToHostels.amount ? "warning" : undefined, value: formatMoney(data.owedToHostels.amount) },
            ]}
          />
          <Segmented
            onChange={setTab}
            options={[
              { label: "Residents", value: "eligible" },
              { count: data.awards.length, label: "Given", value: "awards" },
              { count: data.perks.length, label: "Perks", value: "perks" },
            ]}
            value={tab}
          />

          {tab === "eligible" ? (
            data.eligible.length === 0 ? (
              <Quiet tone="neutral">No certified receipts this quarter yet.</Quiet>
            ) : (
              <Rows>
                {data.eligible.map((row) => (
                  <TintRow
                    icon="ribbon"
                    key={row.residentId}
                    onPress={row.award ? undefined : () => setGiving(row)}
                    subtitle={`${row.hostelName} · ${row.certifiedCount} receipts · ${formatMoney(row.certifiedAmount)}`}
                    title={row.residentName}
                    tone={row.award ? TONE[row.award.status] : "brand"}
                    value={row.award?.title}
                  />
                ))}
              </Rows>
            )
          ) : null}

          {tab === "awards" ? (
            data.awards.length === 0 ? (
              <Quiet tone="neutral">No offers given this quarter.</Quiet>
            ) : (
              <Rows>
                {data.awards.map((row) => (
                  <TintRow
                    icon={row.kind === "FEE_OFF" ? "percent" : "gift"}
                    key={row.id}
                    onPress={row.status === "CANCELLED" ? undefined : () => setAward(row)}
                    subtitle={[row.hostelName, row.title, row.hostelPaidAt ? "Hostel paid" : null].filter(Boolean).join(" · ")}
                    title={row.residentName}
                    tone={TONE[row.status]}
                    value={row.appliedAmount ? formatMoney(row.appliedAmount) : statusLabel(row.status)}
                  />
                ))}
              </Rows>
            )
          ) : null}

          {tab === "perks" ? (
            data.perks.length === 0 ? (
              <Quiet icon="gift" tone="neutral">
                No perks yet.
              </Quiet>
            ) : (
              <Rows>
                {data.perks.map((row) => (
                  <TintRow
                    icon={row.kind === "FEE_OFF" ? "percent" : "gift"}
                    key={row.id}
                    onPress={() => setPerk(row)}
                    subtitle={[terms(row), row.partner].filter(Boolean).join(" · ")}
                    title={row.title}
                    tone={row.isActive ? "success" : "neutral"}
                    value={row.isActive ? "Live" : "Hidden"}
                  />
                ))}
              </Rows>
            )
          ) : null}
        </View>
      )}

      <Sheet onClose={() => setGiving(null)} open={giving !== null} title={giving ? `An offer for ${giving.residentName}` : ""}>
        {giving ? (
          <View className="pb-2">
            {live.length === 0 ? (
              <Quiet icon="gift" tone="neutral">
                No live perk to give. Add one first.
              </Quiet>
            ) : (
              live.map((row) => (
                <TintRow
                  icon={row.kind === "FEE_OFF" ? "percent" : "gift"}
                  key={row.id}
                  onPress={() => give(giving, row)}
                  subtitle={terms(row)}
                  title={row.title}
                />
              ))
            )}
          </View>
        ) : null}
      </Sheet>

      <Sheet onClose={() => setAward(null)} open={award !== null} title={award?.title ?? ""}>
        {award ? (
          <View className="pb-2">
            {award.kind === "GIFT" && award.status === "AWARDED" ? (
              <TintRow icon="gift" onPress={() => void run(() => updateAward(award.id, "deliver"), "Marked delivered")} title="Mark delivered" tone="success" />
            ) : null}
            {award.status === "APPLIED" && !award.hostelPaidAt ? (
              <TintRow icon="cash" onPress={() => void run(() => updateAward(award.id, "hostel-paid"), "Marked paid to hostel")} title="Mark paid to hostel" tone="success" />
            ) : null}
            {award.status === "AWARDED" ? (
              <TintRow
                icon="close-circle"
                onPress={() => {
                  const row = award;
                  setAward(null);
                  openConfirm({
                    confirmLabel: "Cancel offer",
                    destructive: true,
                    message: `${row.residentName} is not told automatically.`,
                    onConfirm: () => run(() => updateAward(row.id, "cancel"), "Offer cancelled"),
                    title: "Cancel this offer?",
                  });
                }}
                title="Cancel offer"
                tone="danger"
              />
            ) : null}
            {award.status !== "AWARDED" && (award.status !== "APPLIED" || award.hostelPaidAt) ? <Quiet>All settled.</Quiet> : null}
          </View>
        ) : null}
      </Sheet>

      <Sheet onClose={() => setPerk(null)} open={perk !== null} title={perk?.title ?? ""}>
        {perk ? (
          <View className="pb-2">
            <TintRow
              icon="pencil"
              onPress={() => {
                setEditing({ id: perk.id, record: Object.fromEntries(Object.keys(BLANK).map((key) => [key, perk[key as keyof Perk]])) });
                setPerk(null);
              }}
              title="Edit"
            />
            <TintRow
              icon={perk.isActive ? "eye-off" : "eye"}
              onPress={() => void run(() => savePerk(perk.id, { isActive: !perk.isActive }), perk.isActive ? "Hidden" : "Live")}
              title={perk.isActive ? "Hide" : "Make live"}
            />
            <TintRow
              icon="trash"
              onPress={() => {
                const row = perk;
                setPerk(null);
                openConfirm({
                  confirmLabel: "Delete",
                  destructive: true,
                  message: "Offers already given keep it.",
                  onConfirm: () => run(() => deletePerk(row.id), "Perk deleted"),
                  title: `Delete “${row.title}”?`,
                });
              }}
              title="Delete"
              tone="danger"
            />
          </View>
        ) : null}
      </Sheet>

      <RecordSheet
        key={editing?.id ?? "new"}
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          await savePerk(editing?.id ?? null, payloadOf(next));
          overview.refresh();
        }}
        open={editing !== null}
        record={editing?.record ?? BLANK}
        spec={SPEC}
        title={editing?.id ? "Edit perk" : "New perk"}
      />
    </Screen>
  );
}
