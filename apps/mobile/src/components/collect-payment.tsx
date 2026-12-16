import { Image } from "expo-image";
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
import { Skeleton } from "@/components/ui/skeleton";
import { WalletMark } from "@/components/ui/wallet-mark";
import { Text } from "@/components/ui/text";
import { useAppSelector } from "@/hooks/redux";
import { useAppTheme } from "@/hooks/use-app-theme";
import { useDates } from "@/hooks/use-dates";
import { readApiError } from "@/lib/api-contract";
import {
  getPaymentProfile,
  getResidentLedger,
  type PaymentProfile,
  recordCashPayment,
  type ResidentLedger,
  voidInvoice,
} from "@/lib/admin-manage-api";
import { billRows } from "@/lib/admin-money";
import { billTitle, type DeskMethod, deskMethods, firstTicked, LABEL, unpaidBills, unpaidFine } from "@/lib/desk-collect";
import { formatMoney } from "@/lib/format";
import { waiveLateFine } from "@/lib/khata-api";
import { toastError, toastSuccess } from "@/lib/toast";
import { fileAssetUrl } from "@/lib/finance-api";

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
  const [voiding, setVoiding] = useState<{ amount: number; invoiceId: string; title: string } | null>(null);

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

  // Under the bill it cancels, named by it: the sheet lists several bills, and a void
  // that hit "the month this sheet opened on" cancelled one nobody was looking at.
  // Nothing paid only — the server refuses a bill with money on it.
  const voidLink = (invoiceId: string, title: string, due: number, paid: number) =>
    paid > 0 ? null : (
      <Pressable
        accessibilityLabel={`Void ${title}`}
        accessibilityRole="button"
        className="min-h-11 flex-row items-center gap-1.5 self-start active:opacity-70"
        hitSlop={4}
        onPress={() => setVoiding({ amount: due, invoiceId, title })}
      >
        <Glyph color={colors.destructive} name="close-circle" size={16} />
        <Text className="text-destructive" variant="label">Void this bill</Text>
      </Pressable>
    );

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
      {openUnpaid ? voidLink(bill.id, dates.period(period), month.dueAmount, month.paidAmount) : null}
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
                    {voidLink(id, billTitle({ lines, period: item.period }, dates.period), item.dueAmount, item.paidAmount)}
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

/**
 * Cancel one bill. Named at the top by its title and amount, so what is voided is
 * what was tapped; the reason goes to the resident word for word. Undone from
 * Payments → Voided & waived, with the owner's password.
 */
function VoidBillForm({
  amount,
  invoiceId,
  onBack,
  onDone,
  title,
}: {
  amount: number;
  invoiceId: string;
  onBack: () => void;
  onDone: () => void;
  title: string;
}) {
  const { colors } = useAppTheme();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();

  const save = async () => {
    if (trimmed.length < 3) {
      setError("Write a short reason. The resident sees it.");
      return;
    }
    setBusy(true);
    try {
      await voidInvoice(invoiceId, trimmed);
      toastSuccess("Bill voided", `${title} · ${formatMoney(amount)}`);
      onDone();
    } catch (caught) {
      setError(readApiError(caught));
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
          <Text variant="caption">Void</Text>
          <Text variant="subtitle">{title}</Text>
        </View>
        <Money value={amount} />
      </View>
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
      <Text variant="caption">It stops being owed now. The owner can bring it back from Voided & waived.</Text>
      <Button
        label={`Void ${formatMoney(amount)} bill`}
        loading={busy}
        onPress={() => void save()}
        size="lg"
        variant="danger"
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
