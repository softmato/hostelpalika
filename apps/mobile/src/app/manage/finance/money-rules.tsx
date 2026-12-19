import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { OpeningBalanceForm } from "@/components/manage/kyc-setup-steps";
import { PdfPreview } from "@/components/receipt-preview";
import { AppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { Card, SectionHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { ListRow } from "@/components/ui/list-row";
import { Screen } from "@/components/ui/screen";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useAppSelector } from "@/hooks/redux";
import { useDates } from "@/hooks/use-dates";
import { useResource } from "@/hooks/use-resource";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import {
  adjustBalance,
  type BalanceAdjustment,
  type BalanceAdjustments,
  balanceAdjustmentsQuery,
  type LeaveRule,
  type MoneyRules,
  moneyRulesQuery,
  type ReceiptSettings,
  receiptPreviewBase64,
  receiptSettingsQuery,
  saveMoneyRules,
  saveReceiptSettings,
} from "@/lib/money-rules-api";
import { formatMoney } from "@/lib/format";
import { toastError, toastSuccess } from "@/lib/toast";

/**
 * Three money rules set once (docs/FIELD_FIXES_2026_10.md): where the
 * statement starts, how a leaving month is charged, and what days away take
 * off. Each section saves on its own.
 *
 * `?section=opening` shows only the opening balance, `?section=leaving` only the
 * move-out and days-away rules — Finance settings has one row for each.
 */
export default function MoneyRulesScreen() {
  const { section } = useLocalSearchParams<{ section?: "adjust" | "leaving" | "opening" }>();
  const query = moneyRulesQuery();
  const rules = useResource<MoneyRules>(query.load, { cacheKey: query.key, topics: query.topics });
  const [editing, setEditing] = useState(false);
  const title =
    section === "opening"
      ? "Opening balance"
      : section === "leaving"
        ? "Check-out & days away"
        : section === "adjust"
          ? "Adjust balance"
          : "Money rules";
  const header = <AppBar accent centerTitle showBack title={title} />;

  if (rules.loading) {
    return (
      <Screen header={header}>
        <View className="gap-4 pt-1">
          <SkeletonCard rows={2} />
          <SkeletonCard rows={3} />
        </View>
      </Screen>
    );
  }

  if (rules.error || !rules.data) {
    return (
      <Screen header={header}>
        <ErrorState message={rules.error ?? "Could not load"} onRetry={rules.reload} />
      </Screen>
    );
  }

  const data = rules.data;

  return (
    <Screen header={header} onRefresh={rules.refresh} refreshing={rules.refreshing} scroll>
      <View className="gap-6 pt-1">
        {section === "adjust" ? <BalanceAdjust /> : null}

        {section === "leaving" || section === "adjust" ? null : (
          <View>
            <SectionHeader subtitle="The statement starts from it" title="Opening balance" />
            {data.openingBalance ? (
              <Card className="gap-3">
                <FactRow label="Amount" value={formatMoney(data.openingBalance.amount)} />
                <FactRow label="As of" value={data.openingBalance.asOf} />
                <Button icon="create" label="Edit" onPress={() => setEditing(true)} variant="outline" />
              </Card>
            ) : (
              <Card>
                <OpeningBalanceForm onSaved={() => rules.refresh()} saved={null} standalone />
              </Card>
            )}
          </View>
        )}

        {section === "opening" || section === "adjust" ? null : (
        <>
        <View>
          <SectionHeader subtitle="What the check-out sheet starts on" title="Leaving month" />
          <Card className="gap-3">
            <Segmented
              onChange={(moveOutCharge) =>
                void saveMoneyRules({ moveOutCharge })
                  .then(() => rules.refresh())
                  .catch((error) => toastError("Not saved", readApiError(error)))
              }
              options={[
                { label: "Full month", value: "FULL_MONTH" },
                { label: "Till the day", value: "TILL_DAY" },
              ]}
              value={data.moveOutCharge}
            />
            <Text variant="caption">
              {data.moveOutCharge === "FULL_MONTH"
                ? "Leaving on the 10th still pays the whole month."
                : "Leaving on the 10th pays 10 days."}{" "}
              It can be changed for each person when they leave.
            </Text>
          </Card>
        </View>

        <NoticeDays days={data.moveOutNoticeDays ?? 0} months={data.moveOutNoticeMonths ?? 0} onSaved={() => rules.refresh()} />

        <DaysAway onSaved={() => rules.refresh()} saved={data.leave} />

        <ReceiptSigner />
        </>
        )}
      </View>

      <Sheet onClose={() => setEditing(false)} open={editing} title="Edit opening balance">
        <OpeningBalanceForm
          onSaved={async () => {
            await rules.refresh();
            setEditing(false);
          }}
          saved={data.openingBalance}
          standalone
        />
      </Sheet>
    </Screen>
  );
}

const ADJUST_MODES = [
  { label: "Add", value: "ADD" },
  { label: "Remove", value: "REMOVE" },
  { label: "Set to", value: "SET" },
] as const;

/**
 * The owner's correction to the statement balance: add, remove, or set it to
 * what the bank says. A reason, then the PIN (checked again by the server);
 * each one stays on the statement and is never deleted.
 */
function BalanceAdjust() {
  const query = balanceAdjustmentsQuery();
  const resource = useResource<BalanceAdjustments>(query.load, { cacheKey: query.key, topics: query.topics });
  const hasPin = useAppSelector((state) => state.auth.account?.hasLockPin === true);
  const dates = useDates();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<BalanceAdjustment["mode"]>("ADD");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  if (resource.loading) {
    return <SkeletonCard rows={2} />;
  }

  if (resource.error || !resource.data) {
    return <ErrorState message={resource.error ?? "Could not load"} onRetry={resource.reload} />;
  }

  const { adjustments, balance } = resource.data;
  const value = Number(amount);
  const typed = amount !== "" && amount !== "-" && Number.isInteger(value);
  const valid =
    typed && (mode === "SET" ? balance !== null && value !== balance : value > 0) && reason.trim().length >= 10;
  const after = balance === null || !typed ? null : mode === "ADD" ? balance + value : mode === "REMOVE" ? balance - value : value;

  const confirm = () => {
    if (!hasPin) {
      toastError("Set a PIN first", "Adjusting the balance needs your app lock PIN.");
      router.push("/settings?section=security");
      return;
    }

    setOpen(false);
    openConfirm({
      confirmLabel: "Adjust",
      destructive: mode === "REMOVE" || (after !== null && balance !== null && after < balance),
      message: `${mode === "SET" ? "Set the balance to" : mode === "ADD" ? "Add" : "Take out"} ${formatMoney(Math.abs(value))}.${
        after === null ? "" : ` New balance ${formatMoney(after)}.`
      } It stays on your statement with your reason.`,
      onConfirm: async (pin) => {
        try {
          await adjustBalance({ amount: value, mode, pin: pin ?? "", reason: reason.trim() });
          toastSuccess("Balance adjusted");
          setAmount("");
          setReason("");
          await resource.refresh();
        } catch (error) {
          toastError("Not adjusted", readApiError(error));
        }
      },
      pin: true,
      title: "Adjust balance?",
    });
  };

  return (
    <View className="gap-6">
      <View>
        <SectionHeader subtitle="Opening balance + money in − money out" title="Balance now" />
        <Card className="gap-3">
          <Text variant="title">{balance === null ? "Too long to total" : formatMoney(balance)}</Text>
          <Button icon="swap-horizontal" label="Adjust balance" onPress={() => setOpen(true)} />
        </Card>
      </View>

      {adjustments.length ? (
        <View>
          <SectionHeader title="Adjustments" />
          <Card padding="px-4 py-1">
            {adjustments.map((row) => (
              <ListRow
                key={row.id}
                right={
                  <Text className={row.amount < 0 ? "text-destructive" : "text-primary"} variant="label">
                    {row.amount < 0 ? "−" : "+"}
                    {formatMoney(Math.abs(row.amount))}
                  </Text>
                }
                subtitle={`${dates.date(row.at)}${row.by ? ` · ${row.by}` : ""}`}
                title={row.reason}
              />
            ))}
          </Card>
        </View>
      ) : null}

      <Sheet onClose={() => setOpen(false)} open={open} title="Adjust balance">
        <View className="gap-4">
          <Segmented
            onChange={(next) => {
              setMode(next);
              setAmount("");
            }}
            options={[...ADJUST_MODES]}
            value={mode}
          />
          <Input
            keyboardType={mode === "SET" ? "numbers-and-punctuation" : "number-pad"}
            label={mode === "SET" ? "New balance (Rs)" : "Amount (Rs)"}
            onChangeText={(text) => setAmount(text.replace(mode === "SET" ? /[^\d-]/g : /\D/g, ""))}
            value={amount}
          />
          <Input
            hint="10 letters at least. It shows on the statement."
            label="Reason"
            maxLength={300}
            multiline
            onChangeText={setReason}
            placeholder="Cash at the desk was Rs 2,000 short"
            value={reason}
          />
          <Card className="gap-1">
            <FactRow label="Now" value={balance === null ? "—" : formatMoney(balance)} />
            <FactRow label="After" value={after === null ? "—" : formatMoney(after)} />
          </Card>
          <Button disabled={!valid} label="Continue" onPress={confirm} />
        </View>
      </Sheet>
    </View>
  );
}

/** How far ahead a resident's leaving day must be (E5), in days or Nepali months. */
function NoticeDays({ days, months, onSaved }: { days: number; months: number; onSaved: () => Promise<void> | void }) {
  const savedUnit: "days" | "months" = months ? "months" : "days";
  const savedCount = String(months || days);
  const [unit, setUnit] = useState(savedUnit);
  const [count, setCount] = useState(savedCount);
  const [busy, setBusy] = useState(false);
  const value = Number.parseInt(count, 10);
  const max = unit === "months" ? 6 : 90;
  const valid = Number.isInteger(value) && value >= 0 && value <= max;
  const wait = unit === "months" ? `${value} ${value === 1 ? "month" : "months"} or more` : `${value} or more days`;

  return (
    <View>
      <SectionHeader subtitle="Residents give notice in the app" title="Check-out notice" />
      <Card className="gap-3">
        <Segmented
          onChange={(next) => {
            setUnit(next);
            // 15 days is not 15 months: a new unit starts from its own usual figure.
            setCount(next === savedUnit ? savedCount : next === "months" ? "1" : "15");
          }}
          options={[
            { label: "Days", value: "days" },
            { label: "Months", value: "months" },
          ]}
          value={unit}
        />
        <Input
          hint={
            !valid ? `0 to ${max} ${unit}.` : value === 0 ? "A resident can pick today or any later day." : `A resident can pick a leaving day ${wait} from today.`
          }
          keyboardType="number-pad"
          label={unit === "months" ? "Notice months" : "Notice days"}
          onChangeText={setCount}
          value={count}
        />
        <Button
          disabled={!valid || (unit === savedUnit && count === savedCount)}
          label="Save"
          loading={busy}
          onPress={() => {
            setBusy(true);
            void saveMoneyRules(
              unit === "months" ? { moveOutNoticeDays: 0, moveOutNoticeMonths: value } : { moveOutNoticeDays: value, moveOutNoticeMonths: 0 },
            )
              .then(async () => {
                toastSuccess("Notice period saved");
                await onSaved();
              })
              .catch((error) => toastError("Not saved", readApiError(error)))
              .finally(() => setBusy(false));
          }}
          variant="secondary"
        />
      </Card>
    </View>
  );
}

function DaysAway({ onSaved, saved }: { onSaved: () => Promise<void> | void; saved: LeaveRule }) {
  const [rule, setRule] = useState(saved);
  const [food, setFood] = useState(String(saved.foodPerDay || ""));
  const [minDays, setMinDays] = useState(String(saved.minDays));
  const [busy, setBusy] = useState(false);

  const next: LeaveRule = { ...rule, foodPerDay: Number(food) || 0, minDays: Math.max(1, Number(minDays) || 1) };
  const dirty = JSON.stringify(next) !== JSON.stringify(saved);

  const save = async () => {
    if (next.enabled && next.mode === "FOOD" && next.foodPerDay <= 0) {
      toastError("How much a day?", "Type the food cost of one day.");
      return;
    }

    setBusy(true);
    try {
      await saveMoneyRules({ leave: next });
      toastSuccess("Days away saved");
      await onSaved();
    } catch (error) {
      toastError("Not saved", readApiError(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <SectionHeader subtitle="Home for a festival, a holiday" title="Days away" />
      <Card className="gap-4">
        <ListRow
          right={
            <Toggle
              accessibilityLabel="Give money off for days away"
              onChange={(enabled) => setRule((current) => ({ ...current, enabled }))}
              value={rule.enabled}
            />
          }
          subtitle={rule.enabled ? "Staff add the days on the resident's page" : "No money off for days away"}
          title="Money off for days away"
        />

        {rule.enabled ? (
          <>
            <Segmented
              onChange={(mode) => setRule((current) => ({ ...current, mode }))}
              options={[
                { label: "Food only", value: "FOOD" },
                { label: "Full day", value: "FULL_DAY" },
              ]}
              value={rule.mode}
            />
            {rule.mode === "FOOD" ? (
              <Input keyboardType="number-pad" label="Food a day (Rs)" onChangeText={setFood} placeholder="150" value={food} />
            ) : (
              <Text variant="caption">A day of their own rent comes off for each day away.</Text>
            )}
            <Input
              hint="Shorter stays away get nothing."
              keyboardType="number-pad"
              label="At least (days)"
              onChangeText={setMinDays}
              value={minDays}
            />
          </>
        ) : null}

        <Button disabled={!dirty} label="Save" loading={busy} onPress={() => void save()} />
      </Card>
    </View>
  );
}

/**
 * What a resident's receipt prints under its signature line ("WOW GROUP" /
 * "Account Department"), with the sample receipt the server draws for it. A
 * branch with none of its own follows its main hostel.
 */
function ReceiptSigner() {
  const query = receiptSettingsQuery();
  const saved = useResource(query.load, { cacheKey: query.key, topics: query.topics });
  const [draft, setDraft] = useState<ReceiptSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const view = saved.data;
  const askBranches = Boolean(view && !view.branch && view.branches > 0);
  const value: ReceiptSettings = { panNumber: "", signerName: "", signerTitle: "", ...(draft ?? view?.settings) };
  // The preview follows the typing, a moment behind it.
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setShown(value), 600);
    return () => clearTimeout(timer);
  }, [value.panNumber, value.signerName, value.signerTitle]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (input: Parameters<typeof saveReceiptSettings>[0], done: string) => {
    setBusy(true);
    void saveReceiptSettings(input)
      .then(async () => {
        toastSuccess(done);
        await saved.refresh();
        setDraft(null);
        setAsking(false);
      })
      .catch((error) => toastError("Not saved", readApiError(error)))
      .finally(() => setBusy(false));
  };

  return (
    <View>
      <SectionHeader subtitle="Printed under the signature" title="Receipts" />
      <Card className="gap-3">
        <Text variant="caption">
          {view?.default
            ? "Filled from your hostel. Change it and save to make it yours."
            : view?.branch
              ? view.inherited
                ? "This branch uses the main hostel's receipt. Save here to give it its own."
                : "This branch has its own receipt."
              : "Every branch uses this unless it sets its own."}
        </Text>
        <Input
          hint="Empty: the staff member who took the money."
          label="Name"
          maxLength={60}
          onChangeText={(signerName) => setDraft({ ...value, signerName })}
          placeholder="e.g. WOW GROUP"
          value={value.signerName}
        />
        <Input
          hint='Empty: "Received by".'
          label="Title"
          maxLength={40}
          onChangeText={(signerTitle) => setDraft({ ...value, signerTitle })}
          placeholder="e.g. Account Department"
          value={value.signerTitle}
        />
        <Input
          hint="Nine digits. Printed under the signature on every bill and receipt. Empty: not printed."
          keyboardType="number-pad"
          label="PAN / VAT number"
          maxLength={9}
          onChangeText={(text) => setDraft({ ...value, panNumber: text.replace(/\D/g, "") })}
          placeholder="601234567"
          value={value.panNumber}
        />
        <PdfPreview
          key={`${shown.panNumber}|${shown.signerName}|${shown.signerTitle}`}
          label="Sample receipt"
          read={() => receiptPreviewBase64({ panNumber: shown.panNumber, signerName: shown.signerName.trim(), signerTitle: shown.signerTitle.trim() })}
        />
        {asking ? (
          <>
            <Text className="font-semibold">Save this for all {view?.branches} branches too?</Text>
            <Button
              label="All branches"
              loading={busy}
              onPress={() => send({ scope: "ALL", panNumber: value.panNumber, signerName: value.signerName.trim(), signerTitle: value.signerTitle.trim() }, "Saved for every branch")}
            />
            <Button
              disabled={busy}
              label="Only main hostel"
              onPress={() => send({ scope: "THIS", panNumber: value.panNumber, signerName: value.signerName.trim(), signerTitle: value.signerTitle.trim() }, "Saved for the main hostel")}
              variant="outline"
            />
            <Button disabled={busy} label="Cancel" onPress={() => setAsking(false)} variant="ghost" />
          </>
        ) : (
          <Button
            disabled={!(draft || view?.default)}
            label="Save"
            loading={busy}
            onPress={() =>
              askBranches ? setAsking(true) : send({ panNumber: value.panNumber, signerName: value.signerName.trim(), signerTitle: value.signerTitle.trim() }, "Receipt saved")
            }
            variant="secondary"
          />
        )}
        {view?.branch && !view.inherited && !view.default ? (
          <Button disabled={busy} label="Use main hostel's details" onPress={() => send({ inherit: true }, "Using the main hostel's receipt")} variant="outline" />
        ) : null}
      </Card>
    </View>
  );
}
