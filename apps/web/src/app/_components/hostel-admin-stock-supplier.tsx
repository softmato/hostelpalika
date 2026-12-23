"use client";

import { type FormEvent, useMemo, useState } from "react";

import { DetailField, EmptyInline, SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { currency, Input, LoadingRows } from "@/app/_components/shared-ui";
import { Pencil, Phone } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { browserApi } from "@/lib/browser-api";
import { formatBsDate } from "@/lib/hostel-day";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";
import { EXPENSE_PAID_BY_LABELS, type ExpensePaidBy } from "@hostel/shared/expenses/categories";
import { parseAmountInput } from "@hostel/shared/expenses/input";
import { STOCK_BILL_STATUS_LABELS } from "@hostel/shared/expenses/stock";

const ENDPOINT = "/api/v1/hostel-admin/stock";
const field = "h-9 w-full rounded-md border border-border bg-background px-3 text-sm";

type LedgerRow = {
  balance: number;
  bill: { billNo: string; items: string; paid: number; status: keyof typeof STOCK_BILL_STATUS_LABELS; total: number } | null;
  change: number;
  id: string;
  kind: "BILL" | "OPENING" | "PAYMENT";
  on: string;
  payment: { amount: number; canCancel: boolean; note: string; paidBy: string; recordedByName: string } | null;
};

type SupplierLedger = {
  billed: number;
  due: number;
  paid: number;
  /** Newest first. */
  rows: LedgerRow[];
  supplier: { active: boolean; id: string; name: string; note?: string; openingDue?: number; phone?: string };
};

/** A small "why" box under a row, for Cancel and Turn down. */
export function ReasonBox({
  action,
  onBack,
  onConfirm,
  placeholder,
}: {
  action: string;
  onBack: () => void;
  onConfirm: (reason: string) => Promise<void>;
  placeholder: string;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (event) => {
        event.preventDefault();

        if (reason.trim().length < 3) {
          toast.error("Write why — a few words.");
          return;
        }

        setBusy(true);

        try {
          await onConfirm(reason.trim());
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        autoFocus
        className={cn(field, "min-w-56 flex-1")}
        maxLength={300}
        onChange={(event) => setReason(event.target.value)}
        placeholder={placeholder}
        value={reason}
      />
      <Button disabled={busy} size="sm" type="submit" variant="destructive">
        {action}
      </Button>
      <Button onClick={onBack} size="sm" type="button" variant="ghost">
        Back
      </Button>
    </form>
  );
}

function rowTitle(row: LedgerRow) {
  if (row.kind === "OPENING") return "Owed before";
  if (row.kind === "PAYMENT") return `Paid · ${EXPENSE_PAID_BY_LABELS[row.payment?.paidBy as ExpensePaidBy] ?? "Cash"}`;
  return row.bill?.billNo ? `Bill ${row.bill.billNo}` : "Bill";
}

function rowDetail(row: LedgerRow) {
  if (row.payment) return [row.payment.recordedByName, row.payment.note].filter(Boolean).join(" · ");
  return row.bill ? `${row.bill.items} · ${currency(row.bill.total)}${row.bill.paid ? `, ${currency(row.bill.paid)} paid` : ""}` : "";
}

/** One supplier like a bank statement: what is owed now, then every bill and payment by day. */
export function SupplierSheet({
  canEdit,
  canSetDue,
  id,
  onChanged,
  onClose,
}: {
  canEdit: boolean;
  /** What was owed before HostelPalika is the owner's to set. */
  canSetDue: boolean;
  id: string | null;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const resource = usePortalResource<SupplierLedger>(id ? `${ENDPOINT}/suppliers/${id}` : null, {
    errorMessage: "Could not load this supplier.",
  });
  const ledger = id ? (resource.data ?? null) : null;
  const [editing, setEditing] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const days = useMemo(() => {
    const map = new Map<string, LedgerRow[]>();
    for (const row of ledger?.rows ?? []) map.set(row.on, [...(map.get(row.on) ?? []), row]);
    return [...map];
  }, [ledger]);

  const close = () => {
    setEditing(false);
    setCancelId(null);
    onClose();
  };

  const cancelPayment = async (paymentId: string, reason: string) => {
    try {
      await browserApi(`${ENDPOINT}/payments/${paymentId}/cancel`, { body: JSON.stringify({ reason }), method: "POST" });
      toast.success("Payment cancelled. It is owed again.");
      setCancelId(null);
      await Promise.all([resource.refreshAsync(), onChanged()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not cancel it.");
    }
  };

  return (
    <Sheet onOpenChange={(open) => (open ? undefined : close())} open={id !== null}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-lg" side="right">
        <SheetHeader className="border-b border-border/60 p-4 pr-12">
          <SheetTitle className="truncate text-base">{ledger?.supplier.name ?? "Supplier"}</SheetTitle>
          <SheetDescription>{ledger?.supplier.phone || "Bills and payments"}</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 p-4">
          {resource.state === "loading" ? <LoadingRows /> : null}
          {resource.state === "error" ? <EmptyInline label={resource.message || "Could not load this supplier."} /> : null}
          {ledger ? (
            <>
              <div>
                <p className="text-[12.5px] text-muted-foreground">{ledger.due < 0 ? "Paid ahead" : "You owe now"}</p>
                <p className={cn("font-heading text-3xl font-semibold tabular-nums", ledger.due > 0 ? "text-destructive" : "text-foreground")}>
                  {currency(Math.abs(ledger.due))}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <DetailField label="All bills" value={currency(ledger.billed)} />
                  <DetailField label="All paid" value={currency(ledger.paid)} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {ledger.supplier.phone ? (
                    <Button asChild size="sm" variant="outline">
                      <a href={`tel:${ledger.supplier.phone}`}>
                        <Phone />
                        Call
                      </a>
                    </Button>
                  ) : null}
                  {canEdit && !editing ? (
                    <Button onClick={() => setEditing(true)} size="sm" variant="outline">
                      <Pencil />
                      Edit
                    </Button>
                  ) : null}
                </div>
              </div>

              {editing ? (
                <EditSupplier
                  canSetDue={canSetDue}
                  onClose={() => setEditing(false)}
                  onSaved={async () => {
                    setEditing(false);
                    await Promise.all([resource.refreshAsync(), onChanged()]);
                  }}
                  supplier={ledger.supplier}
                />
              ) : null}

              {days.length === 0 ? <EmptyInline glyph="receipt" label="No bills yet. Pick this supplier when you Buy." /> : null}
              {days.map(([day, rows]) => (
                <section key={day}>
                  <h3 className="mb-1 text-[12.5px] font-medium text-muted-foreground">{formatBsDate(new Date(`${day}T00:00:00Z`))}</h3>
                  <ul className="divide-y divide-border/60 rounded-xl border border-border/70 px-3">
                    {rows.map((row) => (
                      <li className="py-2.5" key={row.id}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
                              {rowTitle(row)}
                              {row.bill && row.bill.status !== "PAID" ? (
                                <SoftBadge tone={row.bill.status === "DUE" ? "rose" : "amber"}>{STOCK_BILL_STATUS_LABELS[row.bill.status]}</SoftBadge>
                              ) : null}
                            </p>
                            <p className="truncate text-[12.5px] text-muted-foreground">{rowDetail(row)}</p>
                          </div>
                          <div className="shrink-0 text-right tabular-nums">
                            <p className={cn("text-sm font-semibold", row.change < 0 ? "text-emerald-700 dark:text-emerald-400" : "text-foreground")}>
                              {row.change < 0 ? "−" : "+"}
                              {currency(Math.abs(row.change))}
                            </p>
                            <p className="text-[12px] text-muted-foreground">Owed {currency(row.balance)}</p>
                          </div>
                        </div>
                        {row.payment?.canCancel ? (
                          cancelId === row.id ? (
                            <div className="mt-2">
                              <ReasonBox action="Cancel payment" onBack={() => setCancelId(null)} onConfirm={(reason) => cancelPayment(row.id, reason)} placeholder="Why? e.g. Typed twice" />
                            </div>
                          ) : (
                            <Button className="mt-1 h-7 px-2 text-xs text-destructive" onClick={() => setCancelId(row.id)} size="sm" variant="ghost">
                              Cancel payment
                            </Button>
                          )
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function EditSupplier({
  canSetDue,
  onClose,
  onSaved,
  supplier,
}: {
  canSetDue: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  supplier: SupplierLedger["supplier"];
}) {
  const [name, setName] = useState(supplier.name);
  const [phone, setPhone] = useState(supplier.phone ?? "");
  const [owed, setOwed] = useState(String(supplier.openingDue ?? 0));
  const [active, setActive] = useState(supplier.active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const openingDue = parseAmountInput(owed.trim() || "0");
    if (!name.trim()) return setError("Name the shop.");
    if (canSetDue && openingDue === null) return setError("Already owed is whole rupees.");
    setBusy(true);
    setError("");
    try {
      await browserApi(`${ENDPOINT}/suppliers/${supplier.id}`, {
        body: JSON.stringify({ active, name: name.trim(), phone: phone.trim(), ...(canSetDue ? { openingDue } : {}) }),
        method: "PATCH",
      });
      toast.success("Supplier saved.");
      await onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Not saved. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-3 rounded-xl border border-border/70 p-3" onSubmit={save}>
      <Input label="Shop or person" name="name" onChange={(event) => setName(event.target.value)} value={name} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Phone" name="phone" onChange={(event) => setPhone(event.target.value)} type="tel" value={phone} />
        {canSetDue ? <Input label="Already owed (Rs)" name="owed" onChange={(event) => setOwed(event.target.value)} value={owed} /> : null}
      </div>
      <label className="flex items-center justify-between gap-3 text-sm font-medium text-foreground">
        Still buying from them
        <Switch checked={active} label="Still buying from them" onChange={setActive} />
      </label>
      {error ? <p className="text-[13px] text-destructive" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose} size="sm" type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={busy} size="sm" type="submit">
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
