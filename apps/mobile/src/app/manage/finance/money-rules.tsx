import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { OpeningBalanceForm } from "@/components/manage/kyc-setup-steps";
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
  saveMoneyRules,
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
        ? "Move-out & days away"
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
          <SectionHeader subtitle="What the move-out sheet starts on" title="Leaving month" />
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

        <NoticeDays onSaved={() => rules.refresh()} saved={data.moveOutNoticeDays ?? 0} />

        <DaysAway onSaved={() => rules.refresh()} saved={data.leave} />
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

/** How far ahead a resident's leaving day must be (E5). */
function NoticeDays({ onSaved, saved }: { onSaved: () => Promise<void> | void; saved: number }) {
  const [days, setDays] = useState(String(saved));
  const [busy, setBusy] = useState(false);
  const value = Number.parseInt(days, 10);
  const valid = Number.isInteger(value) && value >= 0 && value <= 90;

  return (
    <View>
      <SectionHeader subtitle="Residents give notice in the app" title="Move-out notice" />
      <Card className="gap-3">
        <Input
          hint={valid ? `A resident can pick a leaving day ${value} or more days from today.` : "0 to 90 days."}
          keyboardType="number-pad"
          label="Notice days"
          onChangeText={setDays}
          value={days}
        />
        <Button
          disabled={!valid || value === saved}
          label="Save"
          loading={busy}
          onPress={() => {
            setBusy(true);
            void saveMoneyRules({ moveOutNoticeDays: value })
              .then(async () => {
                toastSuccess("Notice days saved");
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
