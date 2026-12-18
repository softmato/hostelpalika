import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { DateField } from "@/components/stock/stock-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FactRow } from "@/components/ui/layout";
import { RowDivider } from "@/components/ui/list-row";
import { Money } from "@/components/ui/money";
import { Segmented } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import {
  getMoveOutChecklist,
  type LastMonthCharge,
  type MoveOutChecklist,
  type MoveOutPreview,
  saveMoveOutChecklist,
  setLeavingDay,
  writeOffResidentDues,
} from "@/lib/admin-manage-api";
import { readApiError } from "@/lib/api-contract";
import { openConfirm } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { bsDayLong, dayChoicesAround, todayKey } from "@/lib/expenses";
import { toastError, toastSuccess } from "@/lib/toast";

type DepositDecision = "APPROVED" | "PARTIAL" | "FORFEITED" | "PENDING";
type Dues = "KEEP" | "WRITE_OFF";

const DEPOSIT_OPTIONS = [
  { label: "Return all", value: "APPROVED" },
  { label: "Return part", value: "PARTIAL" },
  { label: "Keep", value: "FORFEITED" },
  { label: "Later", value: "PENDING" },
] as const;

const DUES_OPTIONS = [
  { label: "Write off", value: "WRITE_OFF" },
  { label: "Keep as owed", value: "KEEP" },
] as const;

type Resident = {
  /** A per-day stay: billed by the night to the day, no full-month choice, and the day can't be cleared. */
  dailyRate?: number | null;
  /** Their notice day (E5), which the sheet starts on. */
  leavingOn?: string | null;
  depositAmount: number;
  firstName: string;
  id: string;
  status: string;
};

/**
 * Moving somebody out (docs/FIELD_FIXES_2026_10.md §1), from one day picker:
 *
 * - **A day after today** sets their leaving day. The notice rule binds the
 *   resident, not staff, so "notice for the 10th, gone on the 7th" is moved
 *   here. Rent stops that day; Check out happens when they go.
 * - **Today or earlier** checks them out: how the last month is charged, what
 *   happens to anything unpaid, the deposit.
 *
 * Every figure is the server's preview for the day picked — nothing is worked
 * out on the phone. Once they have left, the same sheet settles the deposit and
 * can write off what they still owe.
 */
export function MoveOutSheet({
  checklist,
  onClose,
  onDone,
  open,
  owed,
  resident,
}: {
  checklist: MoveOutChecklist | null;
  onClose: () => void;
  onDone: () => void;
  open: boolean;
  /** What they owe now, from the resident record. */
  owed: number | null;
  resident: Resident;
}) {
  const gone = resident.status === "MOVED_OUT";
  const notice = resident.leavingOn?.slice(0, 10) ?? null;
  const [date, setDate] = useState(() => todayKey());
  // Two weeks ahead for a leaving day, a week back for someone already gone.
  const choices = useMemo(() => dayChoicesAround(7, 14), []);
  const today = todayKey();
  /** A day still to come: this sets the leaving day rather than checking out. */
  const scheduling = !gone && date > today;
  /** The preview, and the day it was read for. */
  const [fetched, setFetched] = useState<{ date: string; preview: MoveOutPreview | null } | null>(null);
  const [seeded, setSeeded] = useState(false);
  const [charge, setCharge] = useState<LastMonthCharge | null>(null);
  const [dues, setDues] = useState<Dues>("WRITE_OFF");
  const [deposit, setDeposit] = useState<DepositDecision>("APPROVED");
  const [partAmount, setPartAmount] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);

  // Each opening starts from what is on file.
  if (open && !seeded) {
    setSeeded(true);
    // The day they gave notice for (E5), or today.
    setDate(notice ?? todayKey());
    setCharge(null);
    setDues("WRITE_OFF");
    setDeposit((checklist?.depositRefundDecision as DepositDecision) ?? "APPROVED");
    setPartAmount(
      checklist?.depositRefundDecision === "PARTIAL" ? String(checklist.depositRefundAmount) : "",
    );
    setWhy(checklist?.damageNotes ?? "");
  }

  if (!open && seeded) setSeeded(false);

  // The preview follows the day; a half-typed date waits.
  useEffect(() => {
    if (!open || gone || !date) return;

    let live = true;

    getMoveOutChecklist(resident.id, date)
      .then((result) => {
        if (!live) return;
        setFetched({ date, preview: result.preview ?? null });
        setCharge((current) => current ?? result.preview?.defaultCharge ?? "TILL_DAY");
      })
      .catch(() => live && setFetched({ date, preview: null }));

    return () => {
      live = false;
    };
  }, [date, gone, open, resident.id]);

  const preview = fetched?.preview ?? null;
  const loading = fetched?.date !== date;

  // A leaving day is always billed till the day; the choice is made at check-out.
  const chosen: LastMonthCharge = scheduling ? "TILL_DAY" : (charge ?? preview?.defaultCharge ?? "TILL_DAY");
  const owedAfter = gone ? (owed ?? 0) : (preview?.owedAfter[chosen] ?? owed ?? 0);
  const paidBack = gone ? 0 : (preview?.paidBack[chosen] ?? 0);
  const hasDeposit = resident.depositAmount > 0;
  const holdsBack = deposit === "PARTIAL" || deposit === "FORFEITED";

  const submit = useCallback(async () => {
    const decision: DepositDecision = hasDeposit ? deposit : "APPROVED";
    const part = Number(partAmount.replace(/[^\d]/g, ""));

    if (decision === "PARTIAL" && !(part > 0)) {
      toastError("How much goes back?", "Type the amount to return, or pick Keep.");
      return;
    }

    setBusy(true);

    if (scheduling) {
      try {
        await setLeavingDay(resident.id, date);
        toastSuccess("Leaving day set", `${resident.firstName} · ${bsDayLong(date)}`);
        onClose();
        onDone();
      } catch (error) {
        toastError("That did not work", readApiError(error));
      } finally {
        setBusy(false);
      }
      return;
    }


    try {
      await saveMoveOutChecklist(resident.id, {
        damageNotes: holdsBack ? why.trim() || undefined : undefined,
        depositRefundAmount: decision === "PARTIAL" ? part : 0,
        depositRefundDecision: decision,
        ...(gone
          ? {}
          : {
              dues: owedAfter > 0 ? dues : "KEEP",
              lastMonthCharge: chosen,
              moveOutDate: date,
            }),
      });
      toastSuccess(gone ? "Deposit updated" : `${resident.firstName} has checked out`);
      onClose();
      onDone();
    } catch (error) {
      toastError("That did not work", readApiError(error));
    } finally {
      setBusy(false);
    }
  }, [chosen, date, deposit, dues, gone, hasDeposit, holdsBack, onClose, onDone, owedAfter, partAmount, resident, scheduling, why]);

  const clearDay = useCallback(() => {
    openConfirm({
      confirmLabel: "They are staying",
      message: `Their leaving day, ${bsDayLong(notice ?? "")}, is cleared and rent carries on as usual.`,
      onConfirm: async () => {
        try {
          await setLeavingDay(resident.id, null);
          toastSuccess("Leaving day cleared");
          onClose();
          onDone();
        } catch (error) {
          toastError("Could not clear it", readApiError(error));
        }
      },
      title: `${resident.firstName} is staying?`,
    });
  }, [notice, onClose, onDone, resident]);

  const writeOff = useCallback(() => {
    openConfirm({
      confirmLabel: "Write off",
      destructive: true,
      pin: true,
      message: `${formatMoney(owed ?? 0)} leaves the hostel's totals. Their bills show it as written off.`,
      onConfirm: async () => {
        try {
          await writeOffResidentDues(resident.id);
          toastSuccess("Written off");
          onClose();
          onDone();
        } catch (error) {
          toastError("Could not write off", readApiError(error));
        }
      },
      title: `Let go of what ${resident.firstName} owes?`,
    });
  }, [onClose, onDone, owed, resident]);

  return (
    <Sheet
      footer={
        <Button
          icon={gone ? undefined : scheduling ? "calendar-check" : "log-out"}
          label={gone ? "Save" : scheduling ? `Set leaving day · ${bsDayLong(date)}` : "Check out now"}
          loading={busy}
          onPress={() => void submit()}
          variant={gone || scheduling ? "primary" : "danger"}
        />
      }
      onClose={onClose}
      open={open}
      tall
      title={gone ? "Deposit" : scheduling ? `${resident.firstName} leaves on` : `Check out ${resident.firstName}`}
    >
      <View className="gap-4 pb-2">
        {gone ? null : (
          <DateField
            choices={choices}
            future
            hint={
              notice && notice !== date
                ? `Gave notice for ${bsDayLong(notice)}. Picking another day moves it.`
                : scheduling
                  ? "Rent stops that day. Check them out when they go."
                  : date < today
                    ? "Already gone: billed till this day."
                    : "Leaving today."
            }
            label="Leaving day"
            onChange={setDate}
            value={date}
          />
        )}

        {!gone && notice && resident.dailyRate == null ? (
          <Button label="Clear leaving day · they are staying" onPress={clearDay} size="sm" variant="outline" />
        ) : null}

        {gone || scheduling ? null : (
          <View className="gap-2">
            <Text variant="label">{preview ? `Last month · ${preview.periodLabel}` : "Last month"}</Text>
            {resident.dailyRate != null ? null : (
              <Segmented
                onChange={setCharge}
                options={[
                  { label: "Full month", value: "FULL_MONTH" },
                  { label: "Till the day", value: "TILL_DAY" },
                ]}
                value={chosen}
              />
            )}
            {loading && !preview ? (
              <Skeleton height={44} radius={14} />
            ) : preview?.lastMonth ? (
              <Text variant="caption">
                {resident.dailyRate != null
                  ? `${formatMoney(preview.lastMonth.TILL_DAY)} — the nights to this day at ${formatMoney(resident.dailyRate)} a night.`
                  : chosen === "FULL_MONTH"
                  ? `${formatMoney(preview.lastMonth.FULL_MONTH)} for the whole month.`
                  : `${formatMoney(preview.lastMonth.TILL_DAY)} for ${preview.stayed} of ${preview.billedDays} days.`}
              </Text>
            ) : (
              <Text variant="caption">This month is billed this way when they leave.</Text>
            )}
          </View>
        )}

        <View className="rounded-2xl border border-border bg-card px-3 py-1">
          <FactRow
            label="Still unpaid"
            value={owedAfter > 0 ? <Money owed value={owedAfter} /> : "Nothing"}
          />
          {paidBack > 0 ? (
            <>
              <RowDivider />
              <FactRow label="Back to them as credit" value={<Money value={paidBack} />} />
            </>
          ) : null}
          <RowDivider />
          <FactRow
            label="Deposit held"
            value={hasDeposit ? <Money value={resident.depositAmount} /> : "None"}
          />
        </View>

        {!gone && !scheduling && owedAfter > 0 ? (
          <View className="gap-2">
            <Text variant="label">Unpaid</Text>
            <Segmented onChange={setDues} options={DUES_OPTIONS} value={dues} />
            <Text variant="caption">
              {dues === "WRITE_OFF"
                ? "Let go: it leaves the dashboard, Money and every total."
                : "Stays on their record as owed."}
            </Text>
          </View>
        ) : null}

        {gone && (owed ?? 0) > 0 ? (
          <Button label={`Write off ${formatMoney(owed ?? 0)}`} onPress={writeOff} variant="outline" />
        ) : null}

        {hasDeposit && !scheduling ? (
          <View className="gap-2">
            <Text variant="label">Deposit</Text>
            <Segmented onChange={setDeposit} options={DEPOSIT_OPTIONS} value={deposit} />
          </View>
        ) : null}

        {hasDeposit && !scheduling && deposit === "PARTIAL" ? (
          <Input
            keyboardType="number-pad"
            label="Amount to return (NPR)"
            onChangeText={setPartAmount}
            value={partAmount}
          />
        ) : null}

        {hasDeposit && !scheduling && holdsBack ? (
          <Input
            label="Why it is held back"
            multiline
            onChangeText={setWhy}
            placeholder="Broken chair, unpaid rent, lost key"
            style={{ height: 72 }}
            value={why}
          />
        ) : null}
      </View>
    </Sheet>
  );
}
