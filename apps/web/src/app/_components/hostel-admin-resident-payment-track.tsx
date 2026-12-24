"use client";

import { bsDaysInMonth } from "@hostel/shared/calendar/bs";
import { billTitle } from "@hostel/shared/constants/bill-title";
import { roomTypeLabel } from "@hostel/shared/constants/room-types";
import { CalendarDays, ReceiptText } from "@/components/icons";
import { type FormEvent, memo, useCallback, useState } from "react";

import { currency, LoadingRows } from "@/app/_components/shared-ui";
import { PinStep } from "@/components/pin-boxes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { browserApi } from "@/lib/browser-api";
import { openDocument } from "@/components/document-viewer";
import { useClientBrand } from "@/components/site-config-provider";
import {
  dayMonthYear,
  dayMonthYearBoth,
  dayMonthYearBs,
  dayMonthYearTime,
  monthLabel,
  movesInLater,
} from "@/lib/format-month";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import { toast } from "@/stores/toast-store";

import {
  EmptyInline,
  InitialsAvatar,
  SoftBadge,
  statusToneFromLabel,
} from "./portal-dashboard-ui";

type LedgerPayment = {
  amount: number;
  method: string;
  occurredAt: string;
  receiptNumber: string | null;
  settledAt: string | null;
  transactionCode: string | null;
};

type BillLine = { amount: number; basis: string; description: string };

const BILL_ORDER: Record<string, number> = { FINE: 2, KHATA: 3 };

/**
 * A bill's lines in reading order — rent, anything taken off, late fine, khata —
 * labelled the way the app's cash sheet labels them (`billRows` in
 * `apps/mobile/src/lib/admin-money.ts`). A discount row exists only when the
 * bill has one.
 */
function billRows(lines: BillLine[]) {
  return lines
    .map((line) => {
      const less = line.amount < 0 || line.basis === "CREDIT";
      const order = BILL_ORDER[line.basis] ?? (less ? 1 : 0);
      const label =
        line.basis === "FINE"
          ? "Late fine"
          : line.basis === "KHATA"
            ? "Khata"
            : less || line.basis === "MANUAL" || !line.description.startsWith("Monthly rent")
              ? line.description
              : "Month rent";
      const detail =
        order === 0 && label === "Month rent"
          ? line.description
          : order >= 2
            ? line.description.replace(/^(Late fine|Khata) — /, "")
            : null;

      return { amount: line.amount, detail, label, less, order };
    })
    .sort((a, b) => a.order - b.order);
}

type LedgerBill = {
  dueAmount: number;
  dueDate: string | null;
  invoiceId: string | null;
  paidAmount: number;
  lines?: BillLine[];
  payments: LedgerPayment[];
  /** Null on a bill with no month: joining charges, old dues. */
  period: string | null;
  status: string;
};

type ResidentLedger = {
  months: LedgerBill[];
  oneOffs?: LedgerBill[];
  resident: {
    fullName: string;
    id: string;
    moveInDate: string | null;
    phone: string | null;
    roomType: string | null;
  };
  totals: {
    monthsBilled: number;
    monthsPaid: number;
    outstanding: number;
    paid: number;
  };
};

type FineToWaive = {
  /** The unpaid part of the fine: all that can still come off. */
  fine: number;
  invoiceId: string;
  title: string;
};

/** What is still owed of a bill's late fine: a payment clears the rent first. Null when nothing is. */
export function unpaidFine(bill: {
  dueAmount: number;
  lines?: { amount: number; basis?: string }[];
  paidAmount: number;
}) {
  const fine = bill.lines?.find((line) => line.basis === "FINE")?.amount ?? 0;

  return Math.max(Math.min(fine, bill.dueAmount - bill.paidAmount), 0);
}

/** Asks how much, then takes all or part of the late fine off one bill, whichever month it is for. */
export function useWaiveFine(onWaived: () => void) {
  const [asking, setAsking] = useState<FineToWaive | null>(null);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const amount = Number(text) || 0;
  const valid = asking !== null && amount >= 1 && amount <= asking.fine;

  const waiveFine = useCallback((target: FineToWaive) => {
    setText(String(target.fine));
    setAsking(target);
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!asking || !valid || saving) return;

    setSaving(true);

    try {
      await browserApi(`/api/v1/hostel-admin/finance/invoices/${asking.invoiceId}/waive-fine`, {
        // All of it goes without a figure, so a fine that grew meanwhile still clears.
        body: JSON.stringify(amount === asking.fine ? {} : { amount }),
        method: "POST",
      });
      toast.success(amount === asking.fine ? "Fine waived." : `${currency(amount)} of the fine waived.`);
      setAsking(null);
      onWaived();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not waive the fine.");
    } finally {
      setSaving(false);
    }
  }

  const waiveDialog = (
    <Dialog onOpenChange={(open) => (open ? undefined : setAsking(null))} open={asking !== null}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Waive late fine</DialogTitle>
          <DialogDescription>
            {asking?.title} · {currency(asking?.fine ?? 0)} fine unpaid
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={save}>
          <label className="grid gap-1.5 text-sm font-semibold text-foreground">
            Amount to waive
            <Input
              autoFocus
              inputMode="numeric"
              onChange={(event) => setText(event.target.value.replace(/\D/g, ""))}
              onFocus={(event) => event.target.select()}
              value={text}
            />
          </label>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {!valid
              ? `Enter 1 to ${currency(asking?.fine ?? 0)}.`
              : amount === asking.fine
                ? "The whole fine comes off and stops growing."
                : `${currency(asking.fine - amount)} of the fine stays on the bill and stops growing.`}
          </p>
          <DialogFooter>
            <Button onClick={() => setAsking(null)} type="button" variant="outline">
              Cancel
            </Button>
            <Button disabled={!valid || saving} type="submit">
              {saving ? "Waiving…" : `Waive ${currency(amount)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );

  return { waiveDialog, waiveFine };
}

function StatSlab({
  hint,
  label,
  value,
}: {
  hint: string;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-base font-bold text-foreground">{value}</p>
      {/* Every tile says what it counts. "0 / 0" on its own is a riddle. */}
      <p className="mt-0.5 text-[10.5px] leading-3 text-muted-foreground">{hint}</p>
    </div>
  );
}

/**
 * One bill of a resident's history: a month, or joining charges and old dues.
 *
 * A billed month that was never paid and a month that was never billed look
 * completely different here on purpose. The second is not a resident problem —
 * it is a billing run that skipped somebody — and rendering both as "unpaid"
 * would send the owner chasing the wrong person.
 */
const LOCKED = new Set(["CREDIT", "FINE", "KHATA"]);
const DEPOSIT_LINE = "Security deposit";

/**
 * Edit a bill: joining charges (admission fee, form fee, deposit) or a month, with
 * the app lock PIN. A deposit collected before HostelPalika comes off the bill but
 * stays on the resident as collected, so the record still says what the hostel
 * holds. A bill with money on it is changed where it stands, never below what is
 * paid; an unpaid one is voided and issued again under a new reference. The
 * finance log keeps who, when and why (`POST /finance/invoices/:id/amend`).
 */
export function useEditBill(onChanged: () => void) {
  const before = useClientBrand() ? "Collected before this portal" : "Collected before HostelPalika";
  const [bill, setBill] = useState<LedgerBill | null>(null);
  const [amounts, setAmounts] = useState<string[]>([]);
  const [collected, setCollected] = useState(false);
  const [reason, setReason] = useState("");
  const [fromDay, setFromDay] = useState(1);
  const [asksPin, setAsksPin] = useState(false);
  const lines = bill?.lines ?? [];
  const paid = bill?.paidAmount ?? 0;
  // A month's rent can start part-way through: "billed from day 10" prorates the first editable line.
  const [bsYear, bsMonth] = (bill?.period ?? "").split("-").map(Number);
  const monthDays = bill?.period && bsYear && bsMonth ? bsDaysInMonth(bsYear, bsMonth) : 0;
  const rentAt = bill?.period ? lines.findIndex((line) => !LOCKED.has(line.basis) && line.amount > 0) : -1;
  const deposit = lines.findIndex((line) => line.description === DEPOSIT_LINE);
  const editable = (line: BillLine) => !LOCKED.has(line.basis) && line.amount >= 0;
  const typed = lines.map((line, index) => (editable(line) ? Number(amounts[index]) || 0 : line.amount));
  const next = typed.map((value, index) => (collected && index === deposit ? 0 : value));
  const total = next.reduce((sum, value) => sum + value, 0);
  const changed = collected || next.some((value, index) => value !== lines[index]?.amount);
  const ready = changed && total >= paid && reason.trim().length >= 3;

  const editBill = useCallback((target: LedgerBill) => {
    setAmounts((target.lines ?? []).map((line) => String(line.amount)));
    setCollected(false);
    setReason("");
    setFromDay(1);
    setAsksPin(false);
    setBill(target);
  }, []);

  function billFrom(day: number) {
    setFromDay(day);
    const full = lines[rentAt]?.amount ?? 0;
    const prorated = Math.round((full * (monthDays - day + 1)) / monthDays);
    setAmounts((current) => current.map((value, at) => (at === rentAt ? String(prorated) : value)));
  }

  async function save(pin: string) {
    if (!bill?.invoiceId) return;

    await browserApi(`/api/v1/hostel-admin/finance/invoices/${bill.invoiceId}/amend`, {
      body: JSON.stringify({
        amounts: next,
        ...(collected ? { depositCollected: typed[deposit] } : {}),
        pin,
        reason: reason.trim(),
      }),
      method: "POST",
    });
    toast.success(total > paid ? `Bill is now ${currency(total)}.` : "Nothing left to pay on this bill.");
    setBill(null);
    onChanged();
  }

  const editDialog = (
    <Dialog onOpenChange={(open) => (open ? undefined : setBill(null))} open={bill !== null}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{asksPin ? "Enter your PIN" : "Edit bill"}</DialogTitle>
          <DialogDescription>
            {bill
              ? `${billTitle(bill, monthLabel)} · ${currency(bill.dueAmount)}${asksPin ? ` to ${currency(total)}` : ""}`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {asksPin ? <PinStep onBack={() => setAsksPin(false)} onPin={save} /> : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) setAsksPin(true);
          }}
        >
          {rentAt >= 0 && monthDays > 0 ? (
            <label className="grid gap-1 text-sm font-semibold text-foreground">
              Billed from
              <select
                className="h-10 rounded-lg border border-input bg-background px-3 text-sm font-normal"
                onChange={(event) => billFrom(Number(event.target.value))}
                value={fromDay}
              >
                {Array.from({ length: monthDays }, (_, at) => (
                  <option key={at} value={at + 1}>
                    {at === 0 ? "The 1st (whole month)" : `Day ${at + 1} to ${monthDays}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {lines.map((line, index) =>
            editable(line) ? (
              <div className="grid gap-1.5" key={index}>
                <label className="grid gap-1 text-sm font-semibold text-foreground">
                  {line.description}
                  <Input
                    inputMode="numeric"
                    onChange={(event) =>
                      setAmounts((current) => current.map((value, at) => (at === index ? event.target.value.replace(/\D/g, "") : value)))
                    }
                    value={amounts[index] ?? ""}
                  />
                </label>
                {index === deposit ? (
                  <label className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2">
                    <span className="text-xs">
                      <span className="block font-semibold text-foreground">{before}</span>
                      <span className="text-muted-foreground">
                        {collected ? `Off the bill · ${currency(typed[deposit] ?? 0)} kept as their deposit` : "Still on the bill"}
                      </span>
                    </span>
                    <Switch checked={collected} label={before} onChange={setCollected} />
                  </label>
                ) : null}
              </div>
            ) : null,
          )}
          <label className="grid gap-1 text-sm font-semibold text-foreground">
            Why
            <Input
              maxLength={200}
              onChange={(event) => setReason(event.target.value)}
              placeholder={`e.g. ${before}`}
              value={reason}
            />
          </label>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {total < paid
              ? `${currency(paid)} is already paid, so the bill cannot be less than that.`
              : !changed
                ? deposit >= 0
                  ? "Change an amount, or mark the deposit as collected."
                  : "Change an amount."
                : paid > 0
                  ? `The bill becomes ${currency(total)}. ${currency(paid)} is paid, ${currency(total - paid)} left.`
                  : total > 0
                    ? `The bill becomes ${currency(total)} under a new reference. The old one stays in the records.`
                    : "Nothing is left to pay: the bill is closed. It stays in the records."}
          </p>
          <DialogFooter>
            <Button onClick={() => setBill(null)} type="button" variant="outline">
              Cancel
            </Button>
            <Button disabled={!ready} type="submit">
              Next
            </Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );

  return { editBill, editDialog };
}

/** The bill as the hostel prints it (`GET /finance/invoices/:id/pdf`), in the document viewer; Download is inside. */
const VOID_REASONS = ["Billed by mistake", "Billed twice", "Wrong amount", "Left before this month"];

/** Cancel a bill nobody has paid towards. The resident reads the reason. */
export function useVoidBill(onChanged: () => void) {
  const [asking, setAsking] = useState<{ amount: number; invoiceId: string; title: string } | null>(null);
  const [reason, setReason] = useState("");
  const [asksPin, setAsksPin] = useState(false);
  const valid = reason.trim().length >= 3;

  const voidBill = useCallback((bill: LedgerBill) => {
    if (!bill.invoiceId) return;
    setReason("");
    setAsksPin(false);
    setAsking({ amount: bill.dueAmount, invoiceId: bill.invoiceId, title: billTitle(bill, monthLabel) });
  }, []);

  async function save(pin: string) {
    if (!asking) return;

    await browserApi(`/api/v1/hostel-admin/finance/invoices/${asking.invoiceId}/void`, {
      body: JSON.stringify({ pin, reason: reason.trim() }),
      method: "POST",
    });
    toast.success({ description: "Undo it from Voided & waived.", title: "Bill voided" });
    setAsking(null);
    onChanged();
  }

  const voidDialog = (
    <Dialog onOpenChange={(open) => (open ? undefined : setAsking(null))} open={asking !== null}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{asksPin ? "Enter your PIN" : "Void this bill?"}</DialogTitle>
          <DialogDescription>
            {asking?.title} · {currency(asking?.amount ?? 0)}
          </DialogDescription>
        </DialogHeader>
        {asksPin ? <PinStep onBack={() => setAsksPin(false)} onPin={save} /> : (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) setAsksPin(true);
          }}
        >
          <div className="flex flex-wrap gap-1.5">
            {VOID_REASONS.map((option) => (
              <button
                aria-pressed={reason === option}
                className={`rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                  reason === option
                    ? "border-role-admin bg-role-admin-soft text-role-admin"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
                key={option}
                onClick={() => setReason(option)}
                type="button"
              >
                {option}
              </button>
            ))}
          </div>
          <label className="grid gap-1.5 text-sm font-semibold text-foreground">
            Reason
            <Input maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Or write your own" value={reason} />
          </label>
          <p className="text-xs text-muted-foreground">The resident sees this reason.</p>
          <DialogFooter>
            <Button onClick={() => setAsking(null)} type="button" variant="outline">
              Cancel
            </Button>
            <Button disabled={!valid} type="submit" variant="destructive">
              Void bill
            </Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  );

  return { voidBill, voidDialog };
}

export function downloadBill(invoiceId: string, title: string) {
  openDocument({
    fileName: `bill-${title.replace(/[^\w-]+/g, "-")}.pdf`,
    title: `Bill · ${title}`,
    url: `/api/v1/hostel-admin/finance/invoices/${invoiceId}/pdf`,
  });
}

/** A payment's receipt, by its number, in the document viewer. */
function openReceipt(receiptNumber: string) {
  openDocument({
    fileName: `${receiptNumber}.pdf`,
    title: `Receipt · ${receiptNumber}`,
    url: `/api/v1/hostel-admin/finance/receipts/${encodeURIComponent(receiptNumber)}/pdf`,
  });
}

function BillRow({
  bill: month,
  onEditBill,
  onVoidBill,
  onWaiveFine,
}: {
  bill: LedgerBill;
  onEditBill: (bill: LedgerBill) => void;
  onVoidBill: (bill: LedgerBill) => void;
  onWaiveFine: (target: FineToWaive) => void;
}) {
  const billed = Boolean(month.invoiceId);
  const outstanding = Math.max(month.dueAmount - month.paidAmount, 0);

  return (
    <li className="rounded-xl border border-border/70 bg-card p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-foreground">{billTitle(month, monthLabel)}</p>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {billed
              ? `${currency(month.dueAmount)}${month.period ? " rent" : ""} · pay by ${dayMonthYearBoth(month.dueDate)}`
              : "No rent invoiced for this month"}
          </p>
        </div>
        <SoftBadge tone={billed ? statusToneFromLabel(month.status) : "slate"}>
          {billed ? month.status.replaceAll("_", " ") : "NOT BILLED"}
        </SoftBadge>
      </div>

      {month.payments.length > 0 ? (
        <ul className="mt-2.5 space-y-1.5 border-t border-border/50 pt-2.5">
          {month.payments.map((payment, index) => (
            <li
              className="flex items-start justify-between gap-3 text-[11.5px]"
              key={`${payment.occurredAt}-${index}`}
            >
              <span className="flex min-w-0 items-start gap-1.5 text-muted-foreground">
                <ReceiptText className="mt-0.5 size-3 shrink-0" />
                <span className="min-w-0">
                  {/* The date the money moved, which is the one an owner
                      cross-checks against a statement — not the day we recorded it. */}
                  Paid {dayMonthYearTime(payment.occurredAt)} ·{" "}
                  {payment.method.replaceAll("_", " ")}
                  {payment.transactionCode ? (
                    <span className="block font-mono text-[10.5px]">
                      {payment.transactionCode}
                    </span>
                  ) : null}
                  {payment.receiptNumber ? (
                    <span className="block">Receipt {payment.receiptNumber}</span>
                  ) : null}
                </span>
              </span>
              <span className="shrink-0 font-semibold text-emerald-700 dark:text-emerald-400">
                {currency(payment.amount)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {billed ? (
        <dl className="mt-2 space-y-1 border-t border-border/50 pt-2 text-[11.5px]">
          {billRows(month.lines ?? []).map((row, index) => (
            <div className="flex items-start justify-between gap-3" key={`${row.order}-${index}`}>
              <dt className="min-w-0">
                <span className="block font-medium text-foreground">{row.label}</span>
                {row.detail ? <span className="block truncate text-muted-foreground">{row.detail}</span> : null}
                {row.order === BILL_ORDER.FINE && unpaidFine(month) > 0 ? (
                  <Button
                    className="mt-1 h-7 px-2.5 text-xs"
                    onClick={() => 
                      onWaiveFine({
                        fine: unpaidFine(month),
                        invoiceId: month.invoiceId!,
                        title: billTitle(month, monthLabel),
                      })
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    Waive fine
                  </Button>
                ) : null}
              </dt>
              <dd className={row.less ? "shrink-0 text-emerald-700 dark:text-emerald-400" : "shrink-0 text-foreground"}>
                {currency(row.amount)}
              </dd>
            </div>
          ))}
          <div className="flex justify-between border-t border-border/50 pt-1 font-semibold text-foreground">
            <dt>Total</dt>
            <dd>{currency(month.dueAmount)}</dd>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <dt>Paid</dt>
            <dd>{currency(month.paidAmount)}</dd>
          </div>
          <div
            className={`flex justify-between font-semibold ${outstanding > 0 ? "text-rose-700 dark:text-rose-400" : "text-foreground"}`}
          >
            <dt>Left</dt>
            <dd>{currency(outstanding)}</dd>
          </div>
        </dl>
      ) : null}

      {billed && month.status !== "VOID" ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button className="h-7 px-2.5 text-xs" onClick={() => downloadBill(month.invoiceId!, billTitle(month, monthLabel))} size="sm" type="button" variant="outline">
            Bill
          </Button>
          {/* Paid (in part or whole): each payment's receipt. */}
          {month.payments
            .filter((payment) => payment.receiptNumber)
            .map((payment) => (
              <Button
                className="h-7 px-2.5 text-xs"
                key={payment.receiptNumber}
                onClick={() => openReceipt(payment.receiptNumber!)}
                size="sm"
                type="button"
                variant="outline"
              >
                Receipt{month.payments.length > 1 ? ` · ${currency(payment.amount)}` : ""}
              </Button>
            ))}
          {/* While something is still owed: joining charges, or a month cut to the days stayed (Poush 10 to 30). */}
          {outstanding > 0 && month.lines?.length ? (
            <Button className="h-7 px-2.5 text-xs" onClick={() => onEditBill(month)} size="sm" type="button" variant="outline">
              Edit bill
            </Button>
          ) : null}
          {/* Only while nothing is paid on it: the server refuses the rest. */}
          {month.paidAmount === 0 && month.payments.length === 0 ? (
            <Button className="h-7 px-2.5 text-xs text-destructive" onClick={() => onVoidBill(month)} size="sm" type="button" variant="ghost">
              Void
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * A resident's whole payment track, opened by clicking their row in the matrix.
 *
 * A right-hand sheet rather than a route: the owner is mid-scan of the month's
 * matrix and comparing this person against the rows around them. Navigating
 * away and back would lose the month, the filter and the scroll position each
 * time, which is enough friction that nobody would use it twice.
 */
export const ResidentPaymentTrackSheet = memo(function ResidentPaymentTrackSheet({
  onClose,
  onWaived,
  residentId,
}: {
  onClose: () => void;
  /** A fine was waived here; every list that counts this bill is out of date. */
  onWaived: () => void;
  residentId: string;
}) {
  const ledger = usePortalResource<ResidentLedger>(
    residentId ? hostelAdminEndpoints.residentLedger(residentId) : null,
    { errorMessage: "Could not load this resident's history." },
  );

  const { waiveDialog, waiveFine } = useWaiveFine(onWaived);
  const { editBill, editDialog } = useEditBill(() => {
    void ledger.refreshAsync();
    onWaived();
  });
  const { voidBill, voidDialog } = useVoidBill(() => {
    void ledger.refreshAsync();
    onWaived();
  });
  const data = ledger.data ?? null;
  const arriving = movesInLater(data?.resident.moveInDate);
  const bills = data ? [...data.months, ...(data.oneOffs ?? [])] : [];

  return (
    <Sheet onOpenChange={(open) => (open ? undefined : onClose())} open={Boolean(residentId)}>
      <SheetContent
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-lg"
        side="right"
      >
        <SheetHeader className="border-b border-border/60 p-4">
          <div className="flex items-center gap-3">
            <InitialsAvatar name={data?.resident.fullName ?? "…"} tone="admin" />
            <div className="min-w-0">
              <SheetTitle className="truncate text-base">
                {data?.resident.fullName ?? "Payment history"}
              </SheetTitle>
              <SheetDescription className="text-[11.5px]">
                Payment history
                {data?.resident.roomType
                  ? ` · ${roomTypeLabel(data.resident.roomType)}`
                  : ""}
                {data?.resident.moveInDate
                  ? ` · ${arriving ? "moves in" : "here since"} ${dayMonthYearBs(data.resident.moveInDate) || dayMonthYear(data.resident.moveInDate)}`
                  : ""}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <div className="space-y-4 p-4">
          {ledger.state === "loading" ? <LoadingRows /> : null}
          {ledger.state === "error" ? (
            <EmptyInline label={ledger.message || "History could not be loaded."} />
          ) : null}

          {data ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <StatSlab
                  hint="deposit and fees included"
                  label="Total paid"
                  value={currency(data.totals.paid)}
                />
                <StatSlab
                  hint="still owed on every bill"
                  label="Outstanding"
                  value={currency(data.totals.outstanding)}
                />
                <StatSlab
                  hint={`of ${data.totals.monthsBilled} month(s) invoiced`}
                  label="Months settled"
                  value={String(data.totals.monthsPaid)}
                />
                <StatSlab
                  hint="months since they checked in"
                  label="Months here"
                  value={String(data.months.length)}
                />
              </div>

              {/* A brand-new resident's whole column reads NOT BILLED, which
                  looks broken rather than early. Say what it means and what
                  fixes it. */}
              {data.totals.monthsBilled === 0 && data.months.length > 0 && !arriving ? (
                <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[12px] leading-4 text-amber-800 dark:text-amber-300">
                  No rent has been invoiced to this resident yet. Use{" "}
                  <span className="font-semibold">Generate Invoices</span> on the
                  payments screen to bill a month.
                </p>
              ) : null}

              {bills.length === 0 ? (
                <EmptyInline label={arriving ? "Rent is billed on the day they check in." : "Nothing billed yet."} />
              ) : (
                <ul className="space-y-2.5">
                  {bills.map((bill) => (
                    <BillRow
                      bill={bill}
                      key={bill.invoiceId ?? bill.period}
                      onEditBill={editBill}
                      onVoidBill={voidBill}
                      onWaiveFine={waiveFine}
                    />
                  ))}
                </ul>
              )}

              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <CalendarDays className="size-3" />
                {arriving
                  ? `Rent is billed when they check in on ${dayMonthYearBs(data.resident.moveInDate) || dayMonthYear(data.resident.moveInDate)}.`
                  : "Every month since check-in is listed, billed or not."}
              </p>
            </>
          ) : null}
        </div>
        {waiveDialog}
        {editDialog}
        {voidDialog}
      </SheetContent>
    </Sheet>
  );
});
