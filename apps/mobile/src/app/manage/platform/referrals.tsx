import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Share, View } from "react-native";

import { Figures, Quiet, Rows, type Tint, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import {
  decideWithdrawal,
  getReferralOverview,
  type HostelReferral,
  listWithdrawals,
  markCommissionPaid,
  type PartnerCode,
  savePartnerCode,
  saveReferralProgram,
  type Withdrawal,
} from "@/lib/platform-owner-api";
import type { Shape, ShapeSpec } from "@/lib/shape";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Referrals — hostels that joined with a code, creator coupons, the payouts
 * creators ask for, and what an inviting hostel earns (web
 * `platform-referrals-page`).
 */

type Tab = "coupons" | "joined" | "payouts" | "program";

const METHOD = { BANK: "Bank", ESEWA: "eSewa", KHALTI: "Khalti" } as const;
const CODE_TONE: Record<PartnerCode["status"], Tint> = { ACTIVE: "success", INACTIVE: "neutral", PENDING: "warning" };

const COUPON_SPEC: ShapeSpec = {
  fields: {
    name: { label: "Creator name" },
    code: { hint: "Empty makes one.", label: "Code" },
    contact: { label: "Phone or email" },
    discountPercent: { hint: "Off the first plan.", label: "Discount %" },
    offerMonths: { label: "Free months" },
    offerDays: { label: "And days" },
    commissionType: {
      label: "Commission",
      options: [
        { label: "Amount per plan", value: "AMOUNT" },
        { label: "Percent of the first plan", value: "PERCENT" },
      ],
    },
    commissionValue: { label: "Commission value" },
    username: { hint: "Their login, to see their earnings." },
    password: { hint: "Leave empty to keep what they have.", secure: true },
    email: { hint: "Optional." },
    note: { hint: "Campaign, city…", multiline: true },
  },
};

const couponRecord = (code: PartnerCode | null): Shape => ({
  ...(code ? {} : { code: "" }),
  commissionType: code?.commissionType ?? "AMOUNT",
  commissionValue: code?.commissionValue ?? 0,
  contact: code?.contact ?? "",
  discountPercent: code?.discountPercent ?? 0,
  email: code?.creator?.email ?? "",
  name: code?.name ?? "",
  note: code?.note ?? "",
  offerDays: code?.offerDays ?? 0,
  offerMonths: code?.offerMonths ?? 0,
  password: "",
  username: code?.creator?.username ?? "",
});

/** The login fields go only when filled and changed, so an edit keeps what is there. */
function couponPayload({ code, email, password, username, ...rest }: Shape, was: PartnerCode | null): Shape {
  return {
    ...rest,
    ...(code ? { code } : {}),
    ...(username && username !== was?.creator?.username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(email && email !== was?.creator?.email ? { email } : {}),
  };
}

const PROGRAM_SPEC: ShapeSpec = {
  fields: {
    enabled: { label: "Hostel referral codes are on" },
    refereeMonths: { label: "New hostel gets months" },
    refereeDays: { label: "And days" },
    referrerMonths: { label: "Inviting hostel gets months" },
    referrerDays: { label: "And days" },
  },
};

export default function ReferralsScreen() {
  const dates = useDates();
  const [tab, setTab] = useState<Tab>("joined");
  const overview = useResource(getReferralOverview, { cacheKey: "platform:referrals" });
  const payouts = useResource(listWithdrawals, { cacheKey: "platform:referrals:payouts" });
  const data = overview.data;
  const [coupon, setCoupon] = useState<PartnerCode | null>(null);
  const [editing, setEditing] = useState<{ was: PartnerCode | null } | null>(null);
  const [program, setProgram] = useState(false);
  const [payout, setPayout] = useState<Withdrawal | null>(null);
  const asked = payouts.data?.filter((row) => row.status === "REQUESTED").length ?? 0;

  const refresh = () => {
    overview.refresh();
    payouts.refresh();
  };

  async function run(work: () => Promise<unknown>, done: string) {
    setCoupon(null);
    setPayout(null);
    try {
      await work();
      toastSuccess(done);
      refresh();
    } catch (error) {
      toastError("Not saved", readApiError(error));
    }
  }

  function payCommission(row: HostelReferral) {
    openConfirm({
      confirmLabel: "Mark paid",
      message: `${formatMoney(row.commission.amount)} to ${row.from} for ${row.hostelName}.`,
      onConfirm: () => run(() => markCommissionPaid(row.id), "Commission marked paid"),
      title: "Commission paid out?",
    });
  }

  return (
    <Screen
      header={
        <AppBar
          actions={<Button icon="add" label="Coupon" onPress={() => setEditing({ was: null })} size="sm" variant="ghost" />}
          showBack
          title="Referrals"
        />
      }
      onRefresh={refresh}
      refreshing={overview.refreshing}
      scroll
    >
      {overview.loading ? (
        <SkeletonRows rows={6} />
      ) : overview.error || !data ? (
        <ErrorState message={overview.error ?? "Could not load."} onRetry={overview.reload} />
      ) : (
        <View className="gap-5 pt-2">
          <Figures
            items={[
              { label: "Joined", value: data.totals.registered },
              { label: "Live", tone: "success", value: data.totals.live },
              { label: "Commission owed", tone: data.totals.commissionOwed ? "warning" : undefined, value: formatMoney(data.totals.commissionOwed) },
            ]}
          />
          <Segmented
            onChange={setTab}
            options={[
              { label: "Joined", value: "joined" },
              { label: "Coupons", value: "coupons" },
              { count: asked, label: "Payouts", value: "payouts" },
              { label: "Hostels", value: "program" },
            ]}
            value={tab}
          />

          {tab === "joined" ? (
            data.referrals.length === 0 ? (
              <Quiet tone="neutral">No hostel has used a code yet.</Quiet>
            ) : (
              <Rows>
                {data.referrals.map((row) => (
                  <TintRow
                    icon="hostel"
                    key={row.id}
                    onPress={row.commission.status === "EARNED" ? () => payCommission(row) : undefined}
                    subtitle={[`From ${row.from}`, row.code, dates.date(row.liveAt ?? row.createdAt)].join(" · ")}
                    title={row.hostelName}
                    tone={row.status === "LIVE" ? "success" : "warning"}
                    value={
                      row.commission.status === "EARNED"
                        ? `Pay ${formatMoney(row.commission.amount)}`
                        : row.commission.status === "PAID"
                          ? "Paid"
                          : row.status === "LIVE"
                            ? "Live"
                            : "Not live"
                    }
                  />
                ))}
              </Rows>
            )
          ) : null}

          {tab === "coupons" ? (
            data.partnerCodes.length === 0 ? (
              <Quiet icon="pricetag" tone="neutral">
                No coupons yet.
              </Quiet>
            ) : (
              <Rows>
                {data.partnerCodes.map((row) => (
                  <TintRow
                    icon="pricetag"
                    key={row.id}
                    onPress={() => setCoupon(row)}
                    subtitle={[row.code, row.offerText || "No offer", `${row.stats.purchased}/${row.stats.registered} bought`].join(" · ")}
                    title={row.name}
                    tone={CODE_TONE[row.status]}
                    value={row.status === "PENDING" ? "Needs an offer" : row.status === "ACTIVE" ? "Active" : "Paused"}
                  />
                ))}
              </Rows>
            )
          ) : null}

          {tab === "payouts" ? (
            payouts.loading ? (
              <SkeletonRows rows={4} />
            ) : !payouts.data?.length ? (
              <Quiet>{payouts.error ?? "No creator has asked for a payout yet."}</Quiet>
            ) : (
              <Rows>
                {payouts.data.map((row) => (
                  <TintRow
                    icon="wallet"
                    key={row.id}
                    onPress={() => setPayout(row)}
                    subtitle={`${METHOD[row.payout.method]} · ${dates.date(row.requestedAt)}${row.status === "REQUESTED" ? "" : ` · ${row.status === "PAID" ? "Paid" : "Turned down"}`}`}
                    title={row.creatorName}
                    tone={row.status === "REQUESTED" ? "warning" : row.status === "PAID" ? "success" : "neutral"}
                    value={formatMoney(row.amount)}
                  />
                ))}
              </Rows>
            )
          ) : null}

          {tab === "program" ? (
            <View className="gap-4">
              <View>
                <FactRow label="Referral codes" value={data.settings.enabled ? "On" : "Off"} />
                <FactRow label="New hostel gets" value={`${data.settings.referee.months} months, ${data.settings.referee.days} days`} />
                <FactRow label="Inviting hostel gets" value={`${data.settings.referrer.months} months, ${data.settings.referrer.days} days`} />
              </View>
              <Button icon="pencil" label="Edit" onPress={() => setProgram(true)} variant="outline" />
            </View>
          ) : null}
        </View>
      )}

      <Sheet onClose={() => setCoupon(null)} open={coupon !== null} title={coupon?.name ?? ""}>
        {coupon ? (
          <View className="gap-3 pb-2">
            <View>
              <FactRow label="Offer" value={coupon.offerText || "None"} />
              <FactRow
                label="Commission"
                value={coupon.commissionType === "PERCENT" ? `${coupon.commissionValue}% of the first plan` : `${formatMoney(coupon.commissionValue)} per plan`}
              />
              <FactRow label="Earned · paid" value={`${formatMoney(coupon.stats.commission)} · ${formatMoney(coupon.stats.paid)}`} />
              {coupon.creator ? <FactRow label="Login" value={coupon.creator.username} /> : null}
            </View>
            <View>
              <TintRow icon="share" onPress={() => void Share.share({ message: coupon.link })} title="Share link" />
              <TintRow
                icon="copy"
                onPress={() => {
                  void Clipboard.setStringAsync(coupon.code);
                  toastSuccess("Code copied", coupon.code);
                }}
                title={`Copy ${coupon.code}`}
              />
              <TintRow
                icon="pencil"
                onPress={() => {
                  setEditing({ was: coupon });
                  setCoupon(null);
                }}
                title="Edit"
              />
              <TintRow
                icon={coupon.status === "ACTIVE" ? "pause-circle" : "play-circle"}
                onPress={() =>
                  void run(
                    () => savePartnerCode(coupon.id, { status: coupon.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }),
                    coupon.status === "ACTIVE" ? "Code paused" : "Code is active",
                  )
                }
                title={coupon.status === "ACTIVE" ? "Pause" : "Activate"}
                tone={coupon.status === "ACTIVE" ? "warning" : "success"}
              />
            </View>
          </View>
        ) : null}
      </Sheet>

      <Sheet onClose={() => setPayout(null)} open={payout !== null} title={payout ? `${formatMoney(payout.amount)} to ${payout.creatorName}` : ""}>
        {payout ? <PayoutForm key={payout.id} onDecide={(status, note) => void run(() => decideWithdrawal(payout.id, status, note), status === "PAID" ? "Marked paid" : "Turned down")} row={payout} /> : null}
      </Sheet>

      <RecordSheet
        key={editing?.was?.id ?? "new"}
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          await savePartnerCode(editing?.was?.id ?? null, couponPayload(next, editing?.was ?? null));
          overview.refresh();
        }}
        open={editing !== null}
        record={couponRecord(editing?.was ?? null)}
        spec={COUPON_SPEC}
        title={editing?.was ? "Edit coupon" : "New coupon"}
      />
      <RecordSheet
        onClose={() => setProgram(false)}
        onSave={async (next) => {
          await saveReferralProgram({
            enabled: next.enabled,
            referee: { days: next.refereeDays, months: next.refereeMonths },
            referrer: { days: next.referrerDays, months: next.referrerMonths },
          });
          overview.refresh();
        }}
        open={program && data !== null}
        record={{
          enabled: data?.settings.enabled ?? true,
          refereeDays: data?.settings.referee.days ?? 0,
          refereeMonths: data?.settings.referee.months ?? 0,
          referrerDays: data?.settings.referrer.days ?? 0,
          referrerMonths: data?.settings.referrer.months ?? 0,
        }}
        spec={PROGRAM_SPEC}
        title="Hostel program"
      />
    </Screen>
  );
}

function PayoutForm({ onDecide, row }: { onDecide: (status: "PAID" | "REJECTED", note: string) => void; row: Withdrawal }) {
  const [note, setNote] = useState("");

  return (
    <View className="gap-4 pb-2">
      <View>
        <FactRow label="Send by" value={METHOD[row.payout.method]} />
        {row.payout.bankName ? <FactRow label="Bank" value={row.payout.bankName} /> : null}
        <FactRow label="Name" value={row.payout.accountName} />
        <FactRow label="Number" value={row.payout.accountNumber} />
        {row.note ? <FactRow label="Note" value={row.note} /> : null}
      </View>
      <Button
        icon="copy"
        label="Copy number"
        onPress={() => {
          void Clipboard.setStringAsync(row.payout.accountNumber);
          toastSuccess("Number copied");
        }}
        variant="outline"
      />
      {row.status === "REQUESTED" ? (
        <>
          <Input hint="The creator reads it." label="Note" onChangeText={setNote} optional value={note} />
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button label="Turn down" onPress={() => onDecide("REJECTED", note)} variant="outline" />
            </View>
            <View className="flex-1">
              <Button label="Mark paid" onPress={() => onDecide("PAID", note)} />
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}
