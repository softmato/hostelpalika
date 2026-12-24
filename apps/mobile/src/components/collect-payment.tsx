import { Image } from "expo-image";
import { bsDaysInMonth } from "@hostel/calendar/bs";
import { takesOnlineOnly } from "@hostel/constants/payment-ways";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, FadeIn, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { BillBreakdown } from "@/components/bill-extras";
import { CopyButton } from "@/components/pay-methods";
import { PaymentTrail } from "@/components/payment-trail";
import { Button } from "@/components/ui/button";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { Glyph } from "@/components/ui/glyph";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/ui/money";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { WalletMark } from "@/components/ui/wallet-mark";
import { Text } from "@/components/ui/text";
import { Toggle } from "@/components/ui/toggle";
import { useAppSelector } from "@/hooks/redux";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import { usePinReady } from "@/hooks/use-pin-ready";
import { readApiError } from "@/lib/api-contract";
import {
  amendInvoice,
  billPdfPath,
  getPaymentProfile,
  getResidentLedger,
  type PaymentProfile,
  recordCashPayment,
  type ResidentLedger,
  voidInvoice,
} from "@/lib/admin-manage-api";
import { billRows } from "@/lib/admin-money";
import { CLIENT } from "@/lib/client-brand";
import { openConfirm } from "@/lib/confirm";
import { billTitle, type DeskMethod, deskMethods, firstTicked, LABEL, unpaidBills, unpaidFine } from "@/lib/desk-collect";
import { formatMoney } from "@/lib/format";
import { waiveLateFine } from "@/lib/khata-api";
import { toastError, toastSuccess } from "@/lib/toast";
import { fileAssetUrl } from "@/lib/finance-api";
import { downloadToDevice } from "@/lib/documents";

const COLLECTED_BEFORE = CLIENT ? "Collected before this app" : "Collected before HostelPalika";

/**
 * Collect a payment at the desk (todo E1–E6). Everything still unpaid, one row
 * per bill — joining charges, then each month; tick, pick Cash or one of the
 * hostel's own online methods, and one button. An online method opens its QR / number inside the sheet.
 * Same rules as web Record payment: one cash call per bill, oldest first.
 */
export function CollectPayment({
  bill,
  collectedBy,
  onDone,
  onTrail,
  oneOffIds,
  onChanged,
  period,
  residentId,
  slip,
  trail,
}: {
  /** The month this sheet was opened from, if it was billed. Its lines head the receipt. */
  bill?: {
    dueAmount: number;
    id: string;
    lines?: { amount: number; basis: string; description: string }[] | null;
    paidAmount: number;
    status: string;
  };
  /** Opens and closes the payment trail; `trail` says which of the two is showing. */
  onTrail: (open: boolean) => void;
  /** The month on screen and the row's bills with no month: what opens ticked. */
  period: string;
  oneOffIds: readonly string[];
  /** A bill was voided or its fine waived here; the list behind the sheet is out of date. */
  onChanged: () => void;
  collectedBy: string;
  onDone: (result: { amount: number; method: DeskMethod; pending: boolean }) => void;
  residentId: string;
  slip: string;
  trail: boolean;
}) {
  const { colors } = useAppTheme();
  const dates = useDates();
  const token = useAppSelector((state) => state.auth.accessToken);
  const [ledger, setLedger] = useState<ResidentLedger | null>(null);
  const [profile, setProfile] = useState<PaymentProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [ticked, setTicked] = useState<string[] | null>(null);
  const [method, setMethod] = useState<DeskMethod>("CASH");
  const [amountText, setAmountText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The undo window after Collect is tapped: the button turns into Cancel and counts down.
  const [arming, setArming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The bill whose fine is being waived; its form takes the sheet over. */
  const [waiving, setWaiving] = useState<{ fine: number; invoiceId: string; title: string } | null>(null);
  /** The bill being voided — the one whose link was tapped, never the month the sheet opened on. */
  const [voiding, setVoiding] = useState<{ amount: number; invoiceId: string; lines: BillLine[]; paid: number; period: string | null; title: string } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([getResidentLedger(residentId).catch(() => null), getPaymentProfile().catch(() => null)]).then(
      ([nextLedger, nextProfile]) => {
        if (!active) return;
        setLedger(nextLedger);
        setProfile(nextProfile);
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [residentId]);

  const unpaid = useMemo(() => unpaidBills(ledger), [ledger]);
  const chosen = ticked ?? firstTicked(unpaid, period, oneOffIds);
  const bills = unpaid.filter((item) => chosen.includes(item.invoiceId!));
  const balance = bills.reduce((sum, item) => sum + item.dueAmount - item.paidAmount, 0);
  const amount = amountText === null ? balance : Number(amountText) || 0;
  const methods = deskMethods(profile);
  const onlineOnly = takesOnlineOnly(profile?.enabledProviders);

  // Any month's fine, not only the one this sheet was opened from: each bill
  // carries its own, and an older one keeps growing until it is paid or waived.
  const waive = (invoiceId: string, title: string, fine: number) => setWaiving({ fine, invoiceId, title });

  const onBillChanged = async () => {
    setWaiving(null);
    setVoiding(null);
    setAmountText(null);
    setTicked(null);
    onChanged();
    setLedger(await getResidentLedger(residentId).catch(() => ledger));
  };

  if (loading) {
    return (
      <View className="gap-3 border-t border-border pt-4">
        <Skeleton height={28} width="40%" />
        <Skeleton height={104} radius={12} />
        <Skeleton height={48} radius={12} />
      </View>
    );
  }

  if (waiving) {
    return <WaiveFineForm {...waiving} onBack={() => setWaiving(null)} onDone={onBillChanged} />;
  }

  if (voiding) {
    return <VoidBillForm {...voiding} onBack={() => setVoiding(null)} onDone={onBillChanged} />;
  }

  if (trail && ledger) {
    return (
      <View className="gap-4">
        <Pressable
          accessibilityRole="button"
          className="min-h-11 flex-row items-center gap-1 self-start active:opacity-70"
          onPress={() => onTrail(false)}
        >
          <Glyph color={colors.primary} name="chevron-back" size={18} />
          <Text className="text-primary" variant="label">Collect payment</Text>
        </Pressable>
        <PaymentTrail ledger={ledger} />
      </View>
    );
  }

  const trailButton = ledger ? (
    <Button icon="time" label="See payment trail" onPress={() => onTrail(true)} variant="secondary" />
  ) : null;

  // The bill as the hostel prints it (GET /finance/invoices/:id/pdf), for the warden to send or print.
  const billLink = (invoiceId: string, title: string) => (
    <Pressable
      accessibilityLabel={`Download bill ${title}`}
      accessibilityRole="button"
      className="min-h-11 flex-row items-center gap-1.5 self-start active:opacity-70"
      hitSlop={4}
      onPress={() =>
        void downloadToDevice({
          extension: "pdf",
          fileName: `bill-${title}`,
          label: `Bill · ${title}`,
          mimeType: "application/pdf",
          url: billPdfPath(invoiceId),
        }).catch((caught) => toastError("Could not download the bill", readApiError(caught)))
      }
    >
      <Glyph color={colors.primary} name="download" size={16} />
      <Text className="text-primary" variant="label">Download bill</Text>
    </Pressable>
  );

  // Under the bill it changes, named by it: the sheet lists several bills, and a void
  // that hit "the month this sheet opened on" cancelled one nobody was looking at.
  // A bill with money on it (joining charges paid in part) can be edited, not voided.
  const voidLink = (invoiceId: string, title: string, due: number, paid: number, lines?: BillLine[] | null, billPeriod: string | null = null) => {
    if (paid > 0 && !lines?.length) return null;
    const label = paid > 0 ? "Edit bill" : lines?.length ? "Edit or void" : "Void this bill";

    return (
      <Pressable
        accessibilityLabel={`${label}, ${title}`}
        accessibilityRole="button"
        className="min-h-11 flex-row items-center gap-1.5 self-start active:opacity-70"
        hitSlop={4}
        onPress={() => setVoiding({ amount: due, invoiceId, lines: lines ?? [], paid, period: billPeriod, title })}
      >
        <Glyph color={paid > 0 ? colors.primary : colors.destructive} name={paid > 0 ? "create" : "close-circle"} size={16} />
        <Text className={paid > 0 ? "text-primary" : "text-destructive"} variant="label">{label}</Text>
      </Pressable>
    );
  };

  // The month this sheet was opened from, read on its own: when it is all there is
  // to collect, or is already paid. Otherwise it is one of the rows to tick.
  const openUnpaid = bill ? unpaid.some((item) => item.invoiceId === bill.id) : false;
  const showList = unpaid.length > 1 || !openUnpaid;
  // The ledger's copy of it: the row behind the sheet still has the fine after a waive.
  const month = bill ? (ledger?.months.find((item) => item.invoiceId === bill.id) ?? bill) : undefined;
  const monthFine = month ? unpaidFine({ ...month, lines: month.lines ?? bill?.lines }) : 0;
  const receiptBill = bill && month && !(openUnpaid && showList) ? (
    <View className="gap-1">
      <BillBreakdown
        dueAmount={month.dueAmount}
        lines={month.lines ?? bill.lines}
        onWaiveFine={monthFine > 0 ? () => waive(bill.id, dates.period(period), monthFine) : undefined}
        paidAmount={month.paidAmount}
      />
      {billLink(bill.id, dates.period(period))}
      {openUnpaid
        ? voidLink(
            bill.id,
            dates.period(period),
            month.dueAmount,
            month.paidAmount,
            month.lines ?? bill.lines,
            ledger?.months.find((item) => item.invoiceId === bill.id)?.period ?? null,
          )
        : null}
    </View>
  ) : null;

  if (unpaid.length === 0) {
    return (
      <View className="gap-4">
        {receiptBill ? (
          <View className="rounded-2xl border border-border bg-card px-4 py-3">{receiptBill}</View>
        ) : (
          <View className="border-t border-border pt-4">
            <Text variant="muted">Nothing unpaid.</Text>
          </View>
        )}
        {trailButton}
      </View>
    );
  }

  const dashed = { borderColor: colors.border, borderStyle: "dashed", borderTopWidth: 1 } as const;

  const toggle = (id: string) => {
    setAmountText(null);
    setTicked(chosen.includes(id) ? chosen.filter((value) => value !== id) : [...chosen, id]);
  };

  const start = () => {
    if (!Number.isInteger(amount) || amount <= 0 || amount > balance) {
      setError(`Enter 1 to ${formatMoney(balance)}.`);
      return;
    }
    setError(null);
    setArming(true);
  };

  const collect = async () => {
    setBusy(true);
    let left = amount;
    let pending = false;
    try {
      // Joining charges, then oldest month first, like web: a part payment clears those first.
      for (const bill of bills) {
        const pay = Math.min(left, bill.dueAmount - bill.paidAmount);
        if (pay <= 0) break;
        const result = await recordCashPayment(bill.invoiceId!, {
          amount: pay,
          cashReceiptNumber: bills.length > 1 ? `${slip}-${bill.period ?? bill.invoiceId!.slice(-6)}` : slip,
          collectedBy,
          // As picked: the server files a QR as a bank payment and lists it as QR.
          // It used to be sent as BANK, which the payment history then showed (ch 34).
          method,
        });
        pending ||= result.pendingApproval;
        left -= pay;
      }
      onDone({ amount, method, pending });
    } catch (caught) {
      setError(readApiError(caught));
      // A bill before the failed one may already be saved: read the ledger again
      // so a retry never collects the same month twice.
      if (left < amount) {
        setLedger(await getResidentLedger(residentId).catch(() => ledger));
        setTicked(null);
        setAmountText(null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Animated.View className="gap-4" layout={LinearTransition.duration(220)}>
      {/* Frozen while the undo timer runs, so what is collected is what was on screen. */}
      <View className="gap-4" pointerEvents={arming ? "none" : "auto"}>
      {/* The receipt: every figure in one strip, the total last. */}
      <View className="rounded-2xl border border-border bg-card px-4 py-3">
        {receiptBill}

        {showList ? (
          <View className="gap-1" style={receiptBill ? [dashed, { marginTop: 12, paddingTop: 8 }] : undefined}>
            <Text variant="caption">{unpaid.length === 1 ? "Due" : "Due · tick to collect"}</Text>
            {unpaid.map((item) => {
              const id = item.invoiceId!;
              const on = chosen.includes(id);
              const opened = id === bill?.id;
              const lines = item.lines ?? (opened ? bill?.lines : null);
              const fine = unpaidFine({ ...item, lines });

              return (
                <View key={id}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    className="min-h-[48px] flex-row items-center gap-3 active:opacity-70"
                    onPress={() => toggle(id)}
                  >
                    <Glyph color={on ? colors.primary : colors.mutedForeground} name={on ? "checkbox" : "square"} size={20} />
                    <View className="flex-1">
                      <Text variant="label">{billTitle({ lines, period: item.period }, dates.period)}</Text>
                      {item.referenceCode ? <Text variant="caption">{item.referenceCode}</Text> : null}
                    </View>
                    <Money value={item.dueAmount - item.paidAmount} />
                  </Pressable>
                  <View className="pb-2 pl-8">
                    {billRows(lines).length > 1 || item.paidAmount > 0 ? (
                      <BillBreakdown
                        dueAmount={item.dueAmount}
                        lines={lines}
                        onWaiveFine={
                          fine > 0
                            ? () => waive(id, billTitle({ lines, period: item.period }, dates.period), fine)
                            : undefined
                        }
                        paidAmount={item.paidAmount}
                      />
                    ) : null}
                    {/* Joining charges, or a month cut to the days stayed (Poush 10 to 30). */}
                    <View className="flex-row flex-wrap gap-x-4">
                      {billLink(id, billTitle({ lines, period: item.period }, dates.period))}
                      {voidLink(id, billTitle({ lines, period: item.period }, dates.period), item.dueAmount, item.paidAmount, lines, item.period ?? null)}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        <View
          className="flex-row items-end justify-between"
          style={[dashed, { marginTop: 12, paddingTop: 10 }]}
        >
          <View>
            <Text variant="subtitle">Total</Text>
            {showList ? (
              <Text variant="caption">{bills.length === 1 ? "1 bill" : `${bills.length} bills`}</Text>
            ) : null}
          </View>
          <Money size="large" value={amount} />
        </View>
      </View>

      {onlineOnly ? <Text variant="caption">Cash only. Residents pay the rest online themselves.</Text> : null}

      {methods.length > 1 ? (
        <View className="flex-row flex-wrap gap-2">
          {methods.map((key) => {
            const on = key === method;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                className={`min-h-12 flex-row items-center gap-2 rounded-full border py-1.5 pl-2 pr-4 ${on ? "border-primary bg-brand-soft" : "border-border"}`}
                key={key}
                onPress={() => setMethod(key)}
              >
                <WalletMark
                  name={key === "BANK" ? (profile?.bankName ?? "BANK") : key}
                  size={32}
                />
                <Text className={on ? "text-primary" : "text-foreground"} variant="label">
                  {LABEL[key]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {method !== "CASH" && profile ? (
        <Animated.View entering={FadeIn.duration(160)} key={method}>
          <MethodDetail colors={colors} method={method} profile={profile} token={token} />
        </Animated.View>
      ) : null}

      {amountText !== null ? (
        <Input
          keyboardType="number-pad"
          label="Amount"
          leading={<Text variant="subtitle">Rs</Text>}
          autoFocus
          onChangeText={(value) => setAmountText(value.replace(/\D/g, ""))}
          // Empty, with the full due as the hint: prefilled, typed digits were
          // appended to it (5850 → 58503000).
          placeholder={String(balance)}
          value={amountText}
        />
      ) : bills.length > 0 ? (
        <Pressable accessibilityRole="button" className="min-h-11 justify-center self-start active:opacity-70" onPress={() => setAmountText("")}>
          <Text className="text-primary" variant="label">Part payment</Text>
        </Pressable>
      ) : null}

      {error ? <Text className="text-destructive" variant="label">{error}</Text> : null}
      </View>

      {arming ? (
        <UndoBar
          onCancel={() => setArming(false)}
          onElapsed={() => {
            setArming(false);
            void collect();
          }}
        />
      ) : (
        <Button
          disabled={bills.length === 0}
          icon={method === "CASH" ? "cash" : "checkmark-circle"}
          label={method === "CASH" ? `Collect ${formatMoney(amount)}` : `Save ${formatMoney(amount)}`}
          loading={busy}
          onPress={start}
          size="lg"
        />
      )}
      {arming ? null : trailButton}
    </Animated.View>
  );
}

/** How much of one bill's late fine to take off: all of it, or a part. */
function WaiveFineForm({
  fine,
  invoiceId,
  onBack,
  onDone,
  title,
}: {
  /** The unpaid part of the fine: all that can still come off. */
  fine: number;
  invoiceId: string;
  onBack: () => void;
  onDone: () => void;
  title: string;
}) {
  const { colors } = useAppTheme();
  // Null: the whole fine. A part is typed into an empty field, like Part payment.
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const amount = text === null ? fine : Number(text) || 0;
  const valid = amount >= 1 && amount <= fine;

  const save = async () => {
    setBusy(true);
    try {
      // All of it goes without a figure, so a fine that grew meanwhile still clears.
      await waiveLateFine(invoiceId, amount === fine ? undefined : amount);
      toastSuccess("Fine waived", amount === fine ? undefined : `${formatMoney(amount)} taken off`);
      onDone();
    } catch (caught) {
      toastError("Could not waive it", readApiError(caught));
      setBusy(false);
    }
  };

  return (
    <View className="gap-4">
      <Pressable
        accessibilityRole="button"
        className="min-h-11 flex-row items-center gap-1 self-start active:opacity-70"
        disabled={busy}
        onPress={onBack}
      >
        <Glyph color={colors.primary} name="chevron-back" size={18} />
        <Text className="text-primary" variant="label">Collect payment</Text>
      </Pressable>
      <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
        <View className="flex-1">
          <Text variant="subtitle">Late fine</Text>
          <Text variant="caption">{title}</Text>
        </View>
        <Money value={fine} />
      </View>
      <Segmented
        onChange={(value) => setText(value === "full" ? null : "")}
        options={[
          { label: "Full fine", value: "full" },
          { label: "Part", value: "part" },
        ]}
        value={text === null ? "full" : "part"}
      />
      {text !== null ? (
        <Input
          autoFocus
          keyboardType="number-pad"
          label="Amount to waive"
          leading={<Text variant="subtitle">Rs</Text>}
          onChangeText={(value) => setText(value.replace(/\D/g, ""))}
          value={text}
        />
      ) : null}
      <Text variant="caption">
        {!valid
          ? `Enter 1 to ${formatMoney(fine)}.`
          : amount === fine
            ? "The whole fine comes off and stops growing."
            : `${formatMoney(fine - amount)} of the fine stays on the bill and stops growing.`}
      </Text>
      <Button disabled={!valid} label={valid ? `Waive ${formatMoney(amount)}` : "Waive fine"} loading={busy} onPress={() => void save()} size="lg" />
    </View>
  );
}

const VOID_REASONS = [
  { label: "Billed by mistake", value: "Billed by mistake" },
  { label: "Billed twice", value: "Billed twice" },
  { label: "Wrong amount", value: "Wrong amount" },
  { label: "Left before this month", value: "Left before this month" },
] as const;

type BillLine = { amount: number; basis: string; description: string };

/** Changed elsewhere: a fine is waived, khata and credits have their own screens. */
const LOCKED_BASIS = new Set(["CREDIT", "FINE", "KHATA"]);
const DEPOSIT_LINE = "Security deposit";

/**
 * Change or cancel one bill. Named at the top by its title and amount, so what
 * changes is what was tapped; the reason goes to the resident word for word, and
 * the app lock PIN is asked before it saves. An unpaid bill is voided and issued
 * again, both kept; one paid in part is changed where it stands, never below what
 * is paid. Who, when and why go to the finance log (`POST /finance/invoices/:id/amend`).
 * A void is undone from Payments → Voided & waived.
 */
function VoidBillForm({
  amount,
  invoiceId,
  lines,
  onBack,
  onDone,
  paid,
  period,
  title,
}: {
  amount: number;
  invoiceId: string;
  lines: BillLine[];
  onBack: () => void;
  onDone: () => void;
  /** What is already paid on it: over 0, the bill is edited and never voided. */
  paid: number;
  /** The bill's BS month ("2083-09"); null for joining charges. */
  period: string | null;
  title: string;
}) {
  const { colors } = useAppTheme();
  const pinReady = usePinReady("Changing a bill needs your app lock PIN.");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [amounts, setAmounts] = useState(() => lines.map((line) => String(line.amount)));
  /** The deposit was collected before HostelPalika: off the bill, kept on the resident. */
  const [collected, setCollected] = useState(false);
  const trimmed = reason.trim();
  // A month's rent can start part-way through: "billed from day 10" prorates the first editable line (as on the web).
  const [fromDay, setFromDay] = useState(1);
  const [bsYear, bsMonth] = (period ?? "").split("-").map(Number);
  const monthDays = period && bsYear && bsMonth ? bsDaysInMonth(bsYear, bsMonth) : 0;
  const rentAt = period ? lines.findIndex((line) => !LOCKED_BASIS.has(line.basis) && line.amount > 0) : -1;
  const billFrom = (day: number) => {
    setFromDay(day);
    const full = lines[rentAt]?.amount ?? 0;
    const prorated = Math.round((full * (monthDays - day + 1)) / monthDays);
    setAmounts((current) => current.map((value, at) => (at === rentAt ? String(prorated) : value)));
  };
  const deposit = lines.findIndex((line) => line.description === DEPOSIT_LINE);
  const editable = (line: BillLine) => !LOCKED_BASIS.has(line.basis) && line.amount >= 0;
  const typed = lines.map((line, index) => (editable(line) ? Number(amounts[index]) || 0 : line.amount));
  const next = typed.map((value, index) => (collected && index === deposit ? 0 : value));
  const changed = collected || next.some((value, index) => value !== lines[index].amount);
  const total = next.reduce((sum, value) => sum + value, 0);
  // Nothing edited is a void; a deposit marked collected is always an edit, so it stays on record.
  const voids = paid === 0 && (!changed || (total <= 0 && !collected));

  const save = () => {
    if (trimmed.length < 3) {
      setError("Write a short reason. The resident sees it.");
      return;
    }
    if (!pinReady()) return;

    openConfirm({
      confirmLabel: voids ? "Void bill" : "Save",
      destructive: voids,
      message: voids ? `${title} · ${formatMoney(amount)}` : `${title} · ${formatMoney(amount)} to ${formatMoney(total)}`,
      onConfirm: async (pin = "") => {
        try {
          if (voids) {
            await voidInvoice(invoiceId, trimmed, pin);
            toastSuccess("Bill voided", `${title} · ${formatMoney(amount)}`);
          } else {
            await amendInvoice(invoiceId, next, trimmed, pin, collected ? typed[deposit] : undefined);
            toastSuccess("Bill edited", `${title} · ${formatMoney(total)}`);
          }
          onDone();
        } catch (caught) {
          setError(readApiError(caught));
        }
      },
      pin: true,
      title: voids ? "Void this bill?" : "Change this bill?",
    });
  };

  return (
    <View className="gap-4">
      <Pressable
        accessibilityRole="button"
        className="min-h-11 flex-row items-center gap-1 self-start active:opacity-70"
        onPress={onBack}
      >
        <Glyph color={colors.primary} name="chevron-back" size={18} />
        <Text className="text-primary" variant="label">Collect payment</Text>
      </Pressable>
      <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
        <View className="flex-1">
          <Text variant="caption">{paid > 0 ? `Edit bill · ${formatMoney(paid)} paid` : "Edit or void"}</Text>
          <Text variant="subtitle">{title}</Text>
        </View>
        <Money value={amount} />
      </View>
      {lines.some(editable) ? (
        <View className="gap-3">
          <Text variant="caption">
            {deposit >= 0 ? "Edit an amount, or mark the deposit as collected." : "Edit an amount."}
          </Text>
          {rentAt >= 0 && monthDays > 0 ? (
            <Select
              label="Billed from"
              onChange={(day) => billFrom(Number(day))}
              options={Array.from({ length: monthDays }, (_, at) => ({
                label: at === 0 ? "The 1st (whole month)" : `Day ${at + 1} to ${monthDays}`,
                value: String(at + 1),
              }))}
              value={String(fromDay)}
            />
          ) : null}
          {lines.map((line, index) =>
            editable(line) ? (
              <View className="gap-2" key={index}>
                <Input
                  keyboardType="number-pad"
                  label={line.description}
                  onChangeText={(value) => setAmounts((current) => current.map((old, at) => (at === index ? value.replace(/\D/g, "") : old)))}
                  value={amounts[index]}
                />
                {index === deposit ? (
                  <View className="flex-row items-center gap-3 rounded-xl bg-muted px-3 py-2">
                    <View className="flex-1">
                      <Text variant="label">{COLLECTED_BEFORE}</Text>
                      <Text variant="caption">
                        {collected ? `Off the bill · ${formatMoney(typed[deposit] ?? 0)} kept as their deposit` : "Still on the bill"}
                      </Text>
                    </View>
                    <Toggle accessibilityLabel={COLLECTED_BEFORE} onChange={setCollected} value={collected} />
                  </View>
                ) : null}
              </View>
            ) : null,
          )}
        </View>
      ) : null}
      <ChoiceChips
        label="Why"
        onToggle={(value) => {
          setReason(value);
          setError(null);
        }}
        options={VOID_REASONS}
        value={VOID_REASONS.some((option) => option.value === trimmed) ? (trimmed as (typeof VOID_REASONS)[number]["value"]) : null}
      />
      <Input
        error={error}
        hint="The resident sees this reason."
        label="Reason"
        maxLength={500}
        multiline
        onChangeText={(value) => {
          setReason(value);
          setError(null);
        }}
        placeholder="Or write your own"
        style={{ height: 72 }}
        value={reason}
      />
      <Text variant="caption">
        {voids
          ? "It stops being owed now. The owner can bring it back from Voided & waived."
          : total < paid
            ? `${formatMoney(paid)} is already paid, so the bill cannot be less than that.`
            : paid > 0
              ? `The bill becomes ${formatMoney(total)}. ${formatMoney(total - paid)} left to pay.`
              : total > 0
                ? `The bill becomes ${formatMoney(total)} under a new reference. The old one stays in Voided & waived.`
                : "Nothing is left to pay. The old bill stays in Voided & waived."}
      </Text>
      <Button
        disabled={!voids && (!changed || total < paid)}
        label={voids ? `Void ${formatMoney(amount)} bill` : "Save"}
        onPress={save}
        size="lg"
        variant={voids ? "danger" : "primary"}
      />
    </View>
  );
}

const UNDO_MS = 5000;

/**
 * Collect, with a way back. Tapping it turns the button into Cancel with a
 * five-second bar draining across it; only when the bar is empty does the
 * payment go through, so a wrong tap costs nothing.
 */
function UndoBar({ onCancel, onElapsed }: { onCancel: () => void; onElapsed: () => void }) {
  const { colors } = useAppTheme();
  const fill = useSharedValue(1);
  const [left, setLeft] = useState(UNDO_MS / 1000);
  const elapsed = useRef(onElapsed);
  useEffect(() => {
    elapsed.current = onElapsed;
  });

  useEffect(() => {
    const started = Date.now();
    fill.set(withTiming(0, { duration: UNDO_MS, easing: Easing.linear }));
    const tick = setInterval(
      () => setLeft(Math.max(0, Math.ceil((UNDO_MS - (Date.now() - started)) / 1000))),
      200,
    );
    const done = setTimeout(() => elapsed.current(), UNDO_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(done);
    };
  }, [fill]);

  const bar = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  return (
    <Pressable
      accessibilityLabel={`Cancel, collecting in ${left} seconds`}
      accessibilityRole="button"
      className="h-14 justify-center overflow-hidden rounded-2xl border border-primary"
      onPress={onCancel}
    >
      <Animated.View
        style={[{ backgroundColor: `${colors.primary}40`, bottom: 0, left: 0, position: "absolute", top: 0 }, bar]}
      />
      <Text className="text-center text-foreground" variant="subtitle">
        {`Cancel · ${left}s`}
      </Text>
    </Pressable>
  );
}

function MethodDetail({
  colors,
  method,
  profile,
  token,
}: {
  colors: ReturnType<typeof useAppTheme>["colors"];
  method: DeskMethod;
  profile: PaymentProfile;
  token: string | null;
}) {
  if (method === "QR" && profile.staticQrAssetId) {
    return (
      <View className="items-center">
        <Image
          contentFit="contain"
          source={{ headers: token ? { Authorization: `Bearer ${token}` } : undefined, uri: fileAssetUrl(profile.staticQrAssetId) }}
          style={{ backgroundColor: colors.card, height: 176, width: 176 }}
        />
      </View>
    );
  }

  const extra = profile.extraAccounts.find((account) => account.kind === method);
  const number =
    method === "ESEWA" ? (profile.esewaId ?? extra?.number) :
    method === "KHALTI" ? (profile.khaltiId ?? extra?.number) :
    (profile.bankAccountNumber ?? extra?.number);
  const caption =
    method === "BANK" ? [profile.bankName ?? extra?.bankName, profile.bankAccountName ?? extra?.accountName].filter(Boolean).join(" · ") : LABEL[method];

  return (
    <View className="flex-row items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3">
      <View className="flex-1">
        <Text variant="caption">{caption}</Text>
        <Text className="text-lg font-bold tracking-wider text-foreground">{number ?? "—"}</Text>
      </View>
      {number ? <CopyButton label={`${LABEL[method]} number`} tone="glyph" value={number} /> : null}
    </View>
  );
}
