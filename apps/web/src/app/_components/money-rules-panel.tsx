"use client";

import { useState } from "react";

import { formatHostelDate } from "@hostel/shared/calendar/bs";

import { PinBoxes } from "@/components/pin-boxes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";

import { currency } from "./shared-ui";

/**
 * Opening balance, the leaving-month rule and days away, on the web
 * (docs/FIELD_FIXES_2026_10.md §1, §4, §9). Same route as the app's Money rules.
 */

type Rules = {
  leave: { enabled: boolean; foodPerDay: number; minDays: number; mode: "FOOD" | "FULL_DAY" };
  moveOutCharge: "FULL_MONTH" | "TILL_DAY";
  moveOutNoticeDays?: number;
  openingBalance: { amount: number; asOf: string } | null;
};

const ENDPOINT = "/api/v1/hostel-admin/finance/money-rules";
const INPUT = "h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary";

function Pill({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      className={cn(
        "h-9 flex-1 rounded-lg border text-sm font-medium",
        active ? "border-primary bg-primary/10 text-primary" : "border-border text-foreground hover:bg-muted",
      )}
      onClick={onClick}
      type="button"
    >
      {label}
    </button>
  );
}

export function MoneyRulesPanel() {
  const resource = usePortalResource<{ rules: Rules }>(ENDPOINT);
  const rules = resource.data?.rules;

  if (!rules) {
    return null;
  }

  return <MoneyRulesForm key={JSON.stringify(rules)} onSaved={() => resource.refreshAsync()} rules={rules} />;
}

function MoneyRulesForm({ onSaved, rules }: { onSaved: () => Promise<unknown>; rules: Rules }) {
  const [amount, setAmount] = useState(rules.openingBalance ? String(rules.openingBalance.amount) : "");
  const [asOf, setAsOf] = useState(rules.openingBalance?.asOf ?? "");
  const [charge, setCharge] = useState(rules.moveOutCharge);
  const [leave, setLeave] = useState(rules.leave);
  const [notice, setNotice] = useState(String(rules.moveOutNoticeDays ?? 0));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const save = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(ENDPOINT, { body: JSON.stringify(body), method: "PUT" });
      setMessage(done);
      await onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-5 rounded-2xl border border-border bg-card p-5">
      <div>
        <h2 className="font-semibold text-foreground">Money rules</h2>
        {message ? <p className="text-xs text-muted-foreground">{message}</p> : null}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Opening balance</h3>
        <p className="text-xs text-muted-foreground">Your bank balance the day you started. The statement starts from it.</p>
        <div className="grid grid-cols-2 gap-2">
          <input className={INPUT} inputMode="numeric" onChange={(event) => setAmount(event.target.value.replace(/[^\d-]/g, ""))} placeholder="Rs" value={amount} />
          <input className={INPUT} onChange={(event) => setAsOf(event.target.value)} type="date" value={asOf} />
        </div>
        <Button
          disabled={busy || !amount || !asOf}
          onClick={() => void save({ openingBalance: { amount: Number(amount), asOf } }, "Opening balance saved.")}
          size="sm"
        >
          Save balance
        </Button>
      </div>

      <BalanceAdjustments />

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Leaving month</h3>
        <div className="flex gap-2">
          {(
            [
              ["FULL_MONTH", "Full month"],
              ["TILL_DAY", "Till the day"],
            ] as const
          ).map(([value, label]) => (
            <Pill
              active={charge === value}
              key={value}
              label={label}
              onClick={() => {
                setCharge(value);
                void save({ moveOutCharge: value }, "Leaving month saved.");
              }}
            />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">What the move-out form starts on. It can be changed per person.</p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Move-out notice</h3>
        <div className="flex gap-2">
          <input
            className={INPUT}
            inputMode="numeric"
            max={90}
            min={0}
            onChange={(event) => setNotice(event.target.value)}
            type="number"
            value={notice}
          />
          <Button
            disabled={busy || String(rules.moveOutNoticeDays ?? 0) === notice}
            onClick={() => void save({ moveOutNoticeDays: Number(notice) }, "Notice days saved.")}
            type="button"
            variant="outline"
          >
            Save
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Days ahead a resident&apos;s leaving day must be. Rent stops on the day they pick.
        </p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Days away</h3>
        <label className="flex items-center gap-2 text-sm">
          <input checked={leave.enabled} onChange={(event) => setLeave({ ...leave, enabled: event.target.checked })} type="checkbox" />
          Money off for days at home or on holiday
        </label>
        {leave.enabled ? (
          <>
            <div className="flex gap-2">
              <Pill active={leave.mode === "FOOD"} label="Food only" onClick={() => setLeave({ ...leave, mode: "FOOD" })} />
              <Pill active={leave.mode === "FULL_DAY"} label="Full day" onClick={() => setLeave({ ...leave, mode: "FULL_DAY" })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {leave.mode === "FOOD" ? (
                <label className="grid gap-1 text-xs font-semibold">
                  Food a day (Rs)
                  <input
                    className={INPUT}
                    inputMode="numeric"
                    onChange={(event) => setLeave({ ...leave, foodPerDay: Number(event.target.value) || 0 })}
                    value={leave.foodPerDay || ""}
                  />
                </label>
              ) : null}
              <label className="grid gap-1 text-xs font-semibold">
                At least (days)
                <input
                  className={INPUT}
                  inputMode="numeric"
                  onChange={(event) => setLeave({ ...leave, minDays: Number(event.target.value) || 1 })}
                  value={leave.minDays}
                />
              </label>
            </div>
          </>
        ) : null}
        <Button disabled={busy} onClick={() => void save({ leave }, "Days away saved.")} size="sm" variant="outline">
          Save days away
        </Button>
      </div>
    </section>
  );
}

type Adjustment = {
  amount: number;
  at: string;
  balanceAfter: number | null;
  balanceBefore: number | null;
  by: string;
  id: string;
  mode: "ADD" | "REMOVE" | "SET";
  reason: string;
};

const ADJUST_ENDPOINT = "/api/v1/hostel-admin/finance/balance-adjustments";
const MODES = [
  ["ADD", "Add"],
  ["REMOVE", "Remove"],
  ["SET", "Set to"],
] as const;

/**
 * The owner's correction to the statement balance: add, remove, or set it to
 * what the bank says. Owner only — a warden's read is refused and nothing shows.
 */
function BalanceAdjustments() {
  const resource = usePortalResource<{ adjustments: Adjustment[]; balance: number | null }>(ADJUST_ENDPOINT);
  const [open, setOpen] = useState(false);

  if (!resource.data) {
    return null;
  }

  const { adjustments, balance } = resource.data;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Balance now</h3>
          <p className="text-lg font-bold tabular-nums">{balance === null ? "Too long to total" : currency(balance)}</p>
        </div>
        <Button onClick={() => setOpen(true)} size="sm" variant="outline">
          Adjust balance
        </Button>
      </div>
      {adjustments.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {adjustments.slice(0, 5).map((row) => (
            <li className="flex items-start justify-between gap-3 px-3 py-2" key={row.id}>
              <div className="min-w-0">
                <p className="truncate">{row.reason}</p>
                <p className="text-xs text-muted-foreground">
                  {formatHostelDate(row.at)}
                  {row.by ? ` · ${row.by}` : ""}
                </p>
              </div>
              <span className={cn("shrink-0 font-semibold tabular-nums", row.amount < 0 ? "text-destructive" : "text-primary")}>
                {row.amount < 0 ? "−" : "+"}
                {currency(Math.abs(row.amount))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <AdjustBalanceDialog balance={balance} onClose={() => setOpen(false)} onDone={() => resource.refreshAsync()} />
      ) : null}
    </div>
  );
}

function AdjustBalanceDialog({
  balance,
  onClose,
  onDone,
}: {
  balance: number | null;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<Adjustment["mode"]>("ADD");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"form" | "pin">("form");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);

  const value = Number(amount);
  const valid =
    amount !== "" &&
    amount !== "-" &&
    Number.isInteger(value) &&
    (mode === "SET" ? balance !== null && value !== balance : value > 0) &&
    reason.trim().length >= 10;
  const after = balance === null ? null : mode === "ADD" ? balance + value : mode === "REMOVE" ? balance - value : value;

  async function submit(entered: string) {
    setBusy(true);
    setError("");

    try {
      await browserApi(ADJUST_ENDPOINT, {
        body: JSON.stringify({ amount: value, mode, pin: entered, reason: reason.trim() }),
        method: "POST",
      });
      await onDone();
      onClose();
    } catch (caught) {
      setPin("");
      setShake(true);
      window.setTimeout(() => setShake(false), 400);
      setError(caught instanceof Error ? caught.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={(next) => (next || busy ? null : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{step === "form" ? "Adjust balance" : "Enter your PIN"}</DialogTitle>
          <DialogDescription>
            {step === "form"
              ? "This changes your statement balance. It stays on the statement with your reason and cannot be deleted."
              : `${mode === "SET" ? "Set the balance to" : mode === "ADD" ? "Add" : "Remove"} ${currency(Math.abs(value))}${after !== null && mode !== "SET" ? ` · new balance ${currency(after)}` : ""}`}
          </DialogDescription>
        </DialogHeader>

        {step === "form" ? (
          <div className="space-y-3">
            <div className="flex gap-2">
              {MODES.map(([key, label]) => (
                <Pill active={mode === key} key={key} label={label} onClick={() => setMode(key)} />
              ))}
            </div>
            <input
              aria-label="Amount"
              className={INPUT}
              inputMode="numeric"
              onChange={(event) =>
                setAmount(event.target.value.replace(mode === "SET" ? /[^\d-]/g : /\D/g, ""))
              }
              placeholder="Rs"
              value={amount}
            />
            <textarea
              aria-label="Reason"
              className={cn(INPUT, "h-20 resize-none py-2")}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Why? e.g. Cash counted at the desk was Rs 2,000 short"
              value={reason}
            />
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Now</dt>
                <dd className="font-semibold tabular-nums">{balance === null ? "—" : currency(balance)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">After</dt>
                <dd className="font-semibold tabular-nums">{after === null || !amount ? "—" : currency(after)}</dd>
              </div>
            </dl>
          </div>
        ) : (
          <div className="space-y-3 py-2">
            <style>{`@keyframes pin-shake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}`}</style>
            <PinBoxes
              disabled={busy}
              label="PIN"
              onChange={(next) => {
                setPin(next);
                if (error) setError("");
              }}
              onComplete={(entered) => void submit(entered)}
              shake={shake}
              value={pin}
            />
          </div>
        )}

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <DialogFooter>
          <Button disabled={busy} onClick={() => (step === "pin" ? setStep("form") : onClose())} variant="outline">
            {step === "pin" ? "Back" : "Cancel"}
          </Button>
          {step === "form" ? (
            <Button disabled={!valid} onClick={() => setStep("pin")}>
              Continue
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Leave = { amount: number; days: number; id: string; label: string; note: string | null };

/** One resident's days away, with add and remove (§9). */
export function ResidentDaysAway({ residentId }: { residentId: string }) {
  const endpoint = `/api/v1/hostel-admin/residents/${residentId}/leave`;
  const resource = usePortalResource<{ leaves: Leave[]; rule: Rules["leave"] }>(endpoint);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const data = resource.data;

  if (!data?.rule.enabled) {
    return null;
  }

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await work();
      setMessage(done);
      await resource.refreshAsync();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/15 p-3 text-sm">
      <p className="font-semibold">Days away</p>
      {data.leaves.map((leave) => (
        <div className="flex items-center gap-2" key={leave.id}>
          <span className="mr-auto">{`${leave.label} · ${leave.days} days`}</span>
          <span className="font-semibold text-success">− Rs {leave.amount.toLocaleString("en-IN")}</span>
          <button
            className="text-xs font-semibold text-destructive"
            disabled={busy}
            onClick={() => void run(() => browserApi(`${endpoint}/${leave.id}`, { method: "DELETE" }), "Removed.")}
            type="button"
          >
            Remove
          </button>
        </div>
      ))}
      <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
        <input className={INPUT} onChange={(event) => setFrom(event.target.value)} type="date" value={from} />
        <input className={INPUT} onChange={(event) => setTo(event.target.value)} type="date" value={to} />
        <Button
          disabled={busy || !from || !to}
          onClick={() => void run(() => browserApi(endpoint, { body: JSON.stringify({ from, to }), method: "POST" }), "Days away added.")}
          size="sm"
        >
          Add
        </Button>
      </div>
      {message ? <p className="text-xs text-muted-foreground">{message}</p> : null}
    </div>
  );
}
