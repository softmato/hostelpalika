import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Share, View } from "react-native";

import { Figures, Quiet, Rows, Section, TintRow } from "@/components/platform-ui";
import { RecordSheet } from "@/components/shape-editor";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { FactRow } from "@/components/ui/layout";
import { Screen } from "@/components/ui/screen";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import type { ShapeSpec } from "@/lib/shape";
import {
  changePassword,
  type CreatorBoard,
  type CreatorPayout,
  getCreatorBoard,
  requestWithdrawal,
  saveCreatorPayout,
  saveCreatorProfile,
} from "@/lib/team-desk-api";
import { toastError, toastSuccess } from "@/lib/toast";

/** A creator's own page: the coupon to share, who used it, what it earned, and asking for the money (web `/c/username`). */

const METHOD = { BANK: "Bank", ESEWA: "eSewa", KHALTI: "Khalti" } as const;

const PAYOUT_SPEC: ShapeSpec = {
  fields: {
    method: { label: "Send to", options: (Object.keys(METHOD) as CreatorPayout["method"][]).map((value) => ({ label: METHOD[value], value })) },
    bankName: { showIf: (row) => row.method === "BANK" },
    accountName: { label: "Name on the account" },
    accountNumber: { label: "Account or wallet number" },
  },
};

const PROFILE_SPEC: ShapeSpec = {
  fields: { photoUrl: { label: "Photo", upload: "image" }, name: {}, username: { hint: "Letters, digits, dots, dashes. It is your login and your link." } },
};

const PASSWORD_SPEC: ShapeSpec = {
  fields: { currentPassword: { label: "Password now", secure: true }, newPassword: { hint: "At least 8 characters", label: "New password", secure: true } },
};

const NO_PAYOUT: CreatorPayout = { accountName: "", accountNumber: "", bankName: "", method: "ESEWA" };

export default function CreatorScreen() {
  const dates = useDates();
  const board = useResource(getCreatorBoard, { cacheKey: "creator:board" });
  const [editing, setEditing] = useState<"password" | "payout" | "profile" | null>(null);
  const data = board.data;
  const waiting = data?.withdrawals.some((row) => row.status === "REQUESTED") ?? false;
  const show = (next: CreatorBoard) => board.setData(() => next);

  function withdraw() {
    if (!data?.payout) {
      setEditing("payout");
      return;
    }
    openConfirm({
      confirmLabel: "Ask for it",
      message: `${formatMoney(data.stats?.available ?? 0)} to ${METHOD[data.payout.method]} ${data.payout.accountNumber}.`,
      onConfirm: async () => {
        try {
          show(await requestWithdrawal());
          toastSuccess("Request sent", "We pay it to your saved account.");
        } catch (error) {
          toastError("Not sent", readApiError(error));
        }
      },
      title: "Withdraw your earnings?",
    });
  }

  return (
    <Screen
      header={
        <AppBar actions={data ? <Button icon="pencil" label="Profile" onPress={() => setEditing("profile")} size="sm" variant="ghost" /> : undefined} showBack title="My earnings" />
      }
      onRefresh={board.refresh}
      refreshing={board.refreshing}
      scroll
    >
      {board.loading ? (
        <SkeletonRows rows={8} />
      ) : board.error || !data ? (
        <ErrorState message={board.error ?? "Could not load."} onRetry={board.reload} />
      ) : (
        <View className="gap-6 pt-2">
          {data.stats ? (
            <>
              <Figures
                items={[
                  { label: "Ready to withdraw", tone: "brand", value: formatMoney(data.stats.available) },
                  { label: "Earned", value: formatMoney(data.stats.earned) },
                  { label: "Paid to you", value: formatMoney(data.stats.paid) },
                ]}
              />
              <Button
                disabled={waiting || data.stats.available <= 0}
                icon="wallet"
                label={waiting ? `${formatMoney(data.stats.requested)} on the way` : "Withdraw"}
                onPress={withdraw}
              />
            </>
          ) : null}

          <Section title="Your coupon">
            {data.code ? (
              <>
                <FactRow label="Code" value={data.code.code} />
                <FactRow label="They get" value={data.code.offerText || "—"} />
                <FactRow
                  label="You earn"
                  value={
                    data.code.commissionType === "PERCENT" ? `${data.code.commissionValue}% of the first plan` : `${formatMoney(data.code.commissionValue)} per plan`
                  }
                />
                {data.code.status === "ACTIVE" ? (
                  <View className="flex-row gap-3 pt-3">
                    <View className="flex-1">
                      <Button
                        icon="copy"
                        label="Copy code"
                        onPress={() => {
                          void Clipboard.setStringAsync(data.code!.code);
                          toastSuccess("Code copied");
                        }}
                        variant="outline"
                      />
                    </View>
                    <View className="flex-1">
                      <Button icon="share" label="Share link" onPress={() => void Share.share({ message: data.code!.link })} />
                    </View>
                  </View>
                ) : (
                  <Quiet tone="warning">{data.code.status === "PENDING" ? "Not approved yet. We set the offer first." : "Paused by HostelPalika."}</Quiet>
                )}
              </>
            ) : (
              <Quiet tone="neutral">No coupon yet.</Quiet>
            )}
          </Section>

          {data.stats ? (
            <Section title="How it is doing">
              <FactRow label="Hostels joined" value={String(data.stats.registered)} />
              <FactRow label="Went live" value={String(data.stats.live)} />
              <FactRow label="Bought a plan" value={String(data.stats.purchased)} />
            </Section>
          ) : null}

          <Section
            action={<Button label={data.payout ? "Edit" : "Add"} onPress={() => setEditing("payout")} size="sm" variant="ghost" />}
            title="Where we send it"
          >
            {data.payout ? (
              <>
                <FactRow label={METHOD[data.payout.method]} value={data.payout.accountNumber} />
                <FactRow label="Name" value={data.payout.accountName} />
                {data.payout.bankName ? <FactRow label="Bank" value={data.payout.bankName} /> : null}
              </>
            ) : (
              <Quiet tone="warning">Add an account before you withdraw.</Quiet>
            )}
          </Section>

          <Section count={data.referrals.length} title="Hostels">
            {data.referrals.length === 0 ? (
              <Quiet tone="neutral">No hostel has used your code yet.</Quiet>
            ) : (
              <Rows>
                {data.referrals.map((row) => (
                  <TintRow
                    icon="hostel"
                    key={row.id}
                    subtitle={`Joined ${dates.date(row.joinedAt)}`}
                    title={row.hostelName}
                    tone={row.status === "LIVE" ? "success" : "neutral"}
                    value={row.commission.status === "NONE" ? "No plan yet" : formatMoney(row.commission.amount)}
                  />
                ))}
              </Rows>
            )}
          </Section>

          <Button icon="key" label="Change password" onPress={() => setEditing("password")} variant="ghost" />

          {data.withdrawals.length ? (
            <Section title="Withdrawals">
              <Rows>
                {data.withdrawals.map((row) => (
                  <TintRow
                    icon="wallet"
                    key={row.id}
                    subtitle={[dates.date(row.requestedAt), row.status === "PAID" ? "Paid" : row.status === "REQUESTED" ? "Waiting" : "Not paid", row.note].filter(Boolean).join(" · ")}
                    title={formatMoney(row.amount)}
                    tone={row.status === "PAID" ? "success" : row.status === "REQUESTED" ? "warning" : "danger"}
                  />
                ))}
              </Rows>
            </Section>
          ) : null}
        </View>
      )}

      <RecordSheet
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          const payout = next as CreatorPayout;
          show(await saveCreatorPayout({ ...payout, bankName: payout.method === "BANK" ? payout.bankName : "" }));
        }}
        open={editing === "payout"}
        record={data?.payout ?? NO_PAYOUT}
        spec={PAYOUT_SPEC}
        title="Where we send your money"
      />
      <RecordSheet
        onClose={() => setEditing(null)}
        onSave={async ({ name, photoUrl, username }) => {
          show(await saveCreatorProfile({ name: String(name), photoUrl: photoUrl ? String(photoUrl) : null, username: String(username) }));
        }}
        open={editing === "profile"}
        record={{ name: data?.account.name ?? "", photoUrl: data?.account.image ?? "", username: data?.account.username ?? "" }}
        spec={PROFILE_SPEC}
        title="Your profile"
      />
      <RecordSheet
        onClose={() => setEditing(null)}
        onSave={async ({ currentPassword, newPassword }) => {
          await changePassword(String(currentPassword), String(newPassword));
        }}
        open={editing === "password"}
        record={{ currentPassword: "", newPassword: "" }}
        spec={PASSWORD_SPEC}
        title="Change password"
      />
    </Screen>
  );
}
