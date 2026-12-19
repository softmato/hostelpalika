"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";

import { formatHostelDate } from "@hostel/shared/calendar/bs";

import { X } from "@/components/icons";
import { PinBoxes } from "@/components/pin-boxes";
import { SectionPanes, SettingRow } from "@/components/section-panes";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { apiUrl } from "@/lib/api-url";
import { browserApi, workspaceSlug } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import {
  type BillLine,
  daysAwayExample,
  leavingMonthExample,
  noticeExample,
  SAMPLE_MONTH,
  SAMPLE_RENT,
} from "@/modules/finance/bill-example";

import { currency } from "./shared-ui";

/**
 * Money rules and the opening balance, on the web
 * (docs/FIELD_FIXES_2026_10.md §1, §4, §9). Same route as the app's Money rules.
 */

type Rules = {
  leave: { enabled: boolean; foodPerDay: number; minDays: number; mode: "FOOD" | "FULL_DAY" };
  moveOutCharge: "FULL_MONTH" | "TILL_DAY";
  moveOutNoticeDays?: number;
  moveOutNoticeMonths?: number;
  openingBalance: { amount: number; asOf: string } | null;
};

const ENDPOINT = "/api/v1/hostel-admin/finance/money-rules";
const INPUT = "h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-primary";
const CARD = "rounded-2xl border border-border bg-card p-5";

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

function useRules() {
  const resource = usePortalResource<{ rules: Rules }>(ENDPOINT);

  return { onSaved: () => resource.refreshAsync(), rules: resource.data?.rules };
}

function useSaveRules(onSaved: () => Promise<unknown>) {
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

  return { busy, note: message ? <p className="pt-3 text-xs text-muted-foreground">{message}</p> : null, save };
}

type SectionProps = { onSaved: () => Promise<unknown>; rules: Rules };

/** How the rule above lands on a bill. */
function ExampleBill({ children, footer, lines, note }: { children?: ReactNode; footer?: ReactNode; lines: BillLine[]; note: string }) {
  const money = (amount: number) => `${amount < 0 ? "− " : ""}${currency(Math.abs(amount))}`;

  return (
    <figure className="mt-5 max-w-lg overflow-hidden rounded-xl border border-border bg-card">
      <figcaption className="border-b border-dashed border-border px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Example bill</p>
        <p className="text-[12.5px] text-muted-foreground">
          Rent {currency(SAMPLE_RENT)}, a {SAMPLE_MONTH}-day month. {note}
        </p>
      </figcaption>
      {children}
      <dl className="px-4 text-[13.5px]">
        {lines.map((line) => (
          <div className="flex items-start justify-between gap-4 border-b border-border py-2.5" key={line.label}>
            <dt>
              {line.label}
              {line.hint ? <span className="block text-xs text-muted-foreground">{line.hint}</span> : null}
            </dt>
            <dd className={cn("shrink-0 tabular-nums", line.amount < 0 && "text-primary")}>{money(line.amount)}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-4 py-3 font-bold">
          <dt>Total</dt>
          <dd className="text-base tabular-nums">{money(lines.reduce((sum, line) => sum + line.amount, 0))}</dd>
        </div>
      </dl>
      {footer ? <div className="space-y-2 border-t border-dashed border-border px-4 py-3 text-[12.5px] text-muted-foreground">{footer}</div> : null}
    </figure>
  );
}

function LeavingMonth({ onSaved, rules }: SectionProps) {
  const [charge, setCharge] = useState(rules.moveOutCharge);
  const { note, save } = useSaveRules(onSaved);

  return (
    <>
      <SettingRow note="What the check-out form starts on. It can be changed per person." title="Rent for the leaving month">
        <div className="flex w-64 gap-2">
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
      </SettingRow>
      {note}
      <ExampleBill {...leavingMonthExample(charge)} />
    </>
  );
}

function MoveOutNotice({ onSaved, rules }: SectionProps) {
  const savedMonths = rules.moveOutNoticeMonths ?? 0;
  const saved = { count: String(savedMonths || (rules.moveOutNoticeDays ?? 0)), unit: savedMonths ? "months" : "days" } as const;
  const [unit, setUnit] = useState<"days" | "months">(saved.unit);
  const [count, setCount] = useState<string>(saved.count);
  const { busy, note, save } = useSaveRules(onSaved);
  const value = Number(count);
  const max = unit === "months" ? 6 : 90;
  const valid = count !== "" && Number.isInteger(value) && value >= 0 && value <= max;

  return (
    <>
      <SettingRow note="How far ahead of today a resident's leaving day must be. 0 means any day." title="Notice period">
        <input
          aria-label={`Notice in ${unit}`}
          className={cn(INPUT, "w-20")}
          inputMode="numeric"
          onChange={(event) => setCount(event.target.value.replace(/\D/g, ""))}
          value={count}
        />
        <div className="flex w-40 gap-2">
          {(
            [
              ["days", "Days"],
              ["months", "Months"],
            ] as const
          ).map(([key, label]) => (
            <Pill
              active={unit === key}
              key={key}
              label={label}
              onClick={() => {
                if (key === unit) return;
                setUnit(key);
                // 15 days is not 15 months: a new unit starts from its own usual figure.
                setCount(key === saved.unit ? saved.count : key === "months" ? "1" : "15");
              }}
            />
          ))}
        </div>
        <Button
          disabled={busy || !valid || (unit === saved.unit && count === saved.count)}
          onClick={() =>
            void save(
              unit === "months" ? { moveOutNoticeDays: 0, moveOutNoticeMonths: value } : { moveOutNoticeDays: value, moveOutNoticeMonths: 0 },
              "Notice period saved.",
            )
          }
          type="button"
          variant="outline"
        >
          Save
        </Button>
      </SettingRow>
      {valid || count === "" ? note : <p className="pt-3 text-xs text-destructive">{`0 to ${max} ${unit}.`}</p>}
      <NoticeStory charge={rules.moveOutCharge} count={value} unit={unit} />
    </>
  );
}

/** Tell, wait, leave, and the bills that follow. */
function NoticeStory({ charge, count, unit }: { charge: Rules["moveOutCharge"]; count: number; unit: "days" | "months" }) {
  const { leaves, lines, timeline, why } = noticeExample(count, unit);

  return (
    <ExampleBill
      footer={
        <>
          <p>No bill after {leaves}.</p>
          {why ? (
            <p>
              {why}{" "}
              {charge === "TILL_DAY"
                ? "If the whole month was already billed, check-out takes the unused days off."
                : "If the whole month was already billed, it stays whole unless you pick Till the day at check-out."}
            </p>
          ) : null}
          <p>This limits only the resident. You can move anyone out on any day.</p>
        </>
      }
      lines={lines}
      note="A resident wants to leave."
    >
      <ol className="border-b border-dashed border-border px-4 py-3">
        {timeline.map((step, index) => (
          <li className="relative flex gap-3 pb-3 last:pb-0" key={step.what}>
            {index < timeline.length - 1 ? <span className="absolute bottom-0 left-[4.5px] top-3.5 w-px bg-border" /> : null}
            <span className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", index === timeline.length - 1 ? "bg-primary" : "bg-border")} />
            <p className="w-24 shrink-0 text-[13.5px] font-semibold">{step.when}</p>
            <p className="text-[13px] text-muted-foreground">{step.what}</p>
          </li>
        ))}
      </ol>
    </ExampleBill>
  );
}

function DaysAway({ onSaved, rules }: SectionProps) {
  const [leave, setLeave] = useState(rules.leave);
  const { busy, note, save } = useSaveRules(onSaved);

  return (
    <>
      <SettingRow note="For days at home or on holiday." title="Money off for days away">
        <input
          aria-label="Money off for days away"
          checked={leave.enabled}
          className="size-5 accent-primary"
          onChange={(event) => setLeave({ ...leave, enabled: event.target.checked })}
          type="checkbox"
        />
      </SettingRow>
      {leave.enabled ? (
        <>
          <SettingRow title="What comes off">
            <div className="flex w-64 gap-2">
              <Pill active={leave.mode === "FOOD"} label="Food only" onClick={() => setLeave({ ...leave, mode: "FOOD" })} />
              <Pill active={leave.mode === "FULL_DAY"} label="Full day" onClick={() => setLeave({ ...leave, mode: "FULL_DAY" })} />
            </div>
          </SettingRow>
          {leave.mode === "FOOD" ? (
            <SettingRow title="Food a day (Rs)">
              <input
                aria-label="Food a day (Rs)"
                className={cn(INPUT, "w-32")}
                inputMode="numeric"
                onChange={(event) => setLeave({ ...leave, foodPerDay: Number(event.target.value) || 0 })}
                value={leave.foodPerDay || ""}
              />
            </SettingRow>
          ) : null}
          <SettingRow note="Shorter stays away take nothing off." title="At least (days)">
            <input
              aria-label="At least (days)"
              className={cn(INPUT, "w-24")}
              inputMode="numeric"
              onChange={(event) => setLeave({ ...leave, minDays: Number(event.target.value) || 1 })}
              value={leave.minDays}
            />
          </SettingRow>
        </>
      ) : null}
      <div className="pt-4">
        <Button disabled={busy} onClick={() => void save({ leave }, "Days away saved.")} size="sm">
          Save days away
        </Button>
      </div>
      {note}
      <ExampleBill {...daysAwayExample(leave)} />
    </>
  );
}

const RECEIPT_ENDPOINT = "/api/v1/hostel-admin/finance/receipt-settings";
type ReceiptSettings = { panNumber: string; signerName: string; signerTitle: string };
type ReceiptSettingsView = { branch: boolean; branches: number; default: boolean; inherited: boolean; settings: ReceiptSettings };

/** The sample receipt as the server draws it, for the signer being typed. */
function useReceiptPreview(value: ReceiptSettings) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let url: string | null = null;
    let live = true;
    const timer = window.setTimeout(async () => {
      const query = new URLSearchParams({ panNumber: value.panNumber, signerName: value.signerName, signerTitle: value.signerTitle });
      const slug = workspaceSlug();
      const response = await fetch(apiUrl(`${RECEIPT_ENDPOINT}/preview?${query}`), {
        credentials: "include",
        headers: slug ? { "x-hostel-id": decodeURIComponent(slug) } : undefined,
      }).catch(() => null);
      if (!live || !response?.ok) return;
      url = URL.createObjectURL(await response.blob());
      if (live) setSrc(url);
    }, 450);

    return () => {
      live = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [value.panNumber, value.signerName, value.signerTitle]);

  return src;
}

/**
 * What a resident's receipt prints under its signature line. A branch with
 * none of its own follows its main hostel, so setting it once on the main
 * hostel sets every branch.
 */
function ReceiptSigner() {
  const resource = usePortalResource<ReceiptSettingsView>(RECEIPT_ENDPOINT);
  const view = resource.data;
  const [draft, setDraft] = useState<ReceiptSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState(false);
  const value = draft ?? view?.settings ?? { panNumber: "", signerName: "", signerTitle: "" };
  const preview = useReceiptPreview(value);
  const askBranches = Boolean(view && !view.branch && view.branches > 0);

  const send = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(RECEIPT_ENDPOINT, { body: JSON.stringify(body), method: "PUT" });
      await resource.refreshAsync();
      setDraft(null);
      setAsking(false);
      setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div>
        <p className="mb-3 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          {view?.default
            ? "Filled from your hostel. Change it and save to make it yours."
            : view?.branch
              ? view.inherited
                ? "This branch uses the main hostel's receipt. Save here to give it its own."
                : "This branch has its own receipt."
              : "Every branch uses this unless it sets its own."}
        </p>
        <SettingRow note="Under the signature line. Empty: the staff member who took the money." title="Name">
          <input
            aria-label="Name under the signature"
            className={cn(INPUT, "w-64")}
            maxLength={60}
            onChange={(event) => setDraft({ ...value, signerName: event.target.value })}
            placeholder="e.g. WOW GROUP"
            value={value.signerName}
          />
        </SettingRow>
        <SettingRow note='Under the name. Empty: "Received by".' title="Title">
          <input
            aria-label="Title under the name"
            className={cn(INPUT, "w-64")}
            maxLength={40}
            onChange={(event) => setDraft({ ...value, signerTitle: event.target.value })}
            placeholder="e.g. Account Department"
            value={value.signerTitle}
          />
        </SettingRow>
        <SettingRow note="Nine digits. Printed under the signature on every bill and receipt. Empty: not printed." title="PAN / VAT number">
          <input
            aria-label="PAN or VAT number"
            className={cn(INPUT, "w-64 font-mono")}
            inputMode="numeric"
            maxLength={9}
            onChange={(event) => setDraft({ ...value, panNumber: event.target.value.replace(/\D/g, "") })}
            placeholder="601234567"
            value={value.panNumber}
          />
        </SettingRow>
        <div className="flex flex-wrap gap-2 pt-4">
          {asking ? (
            <>
              <span className="w-full text-sm font-medium">Save this for all {view?.branches} branches too?</span>
              <Button disabled={busy} onClick={() => void send({ ...value, scope: "ALL" }, "Saved for the main hostel and every branch.")} size="sm">
                All branches
              </Button>
              <Button disabled={busy} onClick={() => void send({ ...value, scope: "THIS" }, "Saved for the main hostel only.")} size="sm" variant="outline">
                Only main hostel
              </Button>
              <Button disabled={busy} onClick={() => setAsking(false)} size="sm" variant="ghost">
                Cancel
              </Button>
            </>
          ) : (
            <Button
              disabled={busy || !(draft || view?.default)}
              onClick={() => (askBranches ? setAsking(true) : void send(value, "Receipt saved."))}
              size="sm"
            >
              Save receipt
            </Button>
          )}
          {view?.branch && !view.inherited && !view.default ? (
            <Button disabled={busy} onClick={() => void send({ inherit: true }, "Using the main hostel's receipt.")} size="sm" variant="outline">
              Use main hostel&apos;s details
            </Button>
          ) : null}
        </div>
        {message ? <p className="pt-3 text-xs text-muted-foreground">{message}</p> : null}
      </div>
      <figure className="overflow-hidden rounded-xl border border-border bg-white">
        <figcaption className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Sample receipt
        </figcaption>
        {preview ? (
          <iframe className="aspect-[1.414] w-full" src={`${preview}#toolbar=0&navpanes=0&view=FitH`} title="Sample receipt" />
        ) : (
          <div className="aspect-[1.414] w-full animate-pulse bg-muted/40" />
        )}
      </figure>
    </div>
  );
}

const BILL_FACTS = [
  ["First bill", "At registration: to the month end, or a whole month on Same day."],
  ["Then", "One bill a month: on the 1st, or on their own day."],
  ["Due", "On the bill's last day, or after the late-fine free days."],
  ["Reminders", "7 and 5 days before, then twice a day from 3 days until paid."],
  ["Leaving", "They pick the day, rent stops on it, the warden moves them out."],
] as const;

/** The leaving-month rule, move-out notice, days away and how bills work, one section each. */
export function MoneyRulesPanel() {
  const { onSaved, rules } = useRules();

  if (!rules) {
    return null;
  }

  return (
    <SectionPanes
      sections={[
        {
          content: <LeavingMonth onSaved={onSaved} rules={rules} />,
          glyph: "log-out",
          group: 0,
          id: "leaving",
          keywords: "rent full month till the day check out",
          label: "Leaving month",
        },
        {
          content: <MoveOutNotice onSaved={onSaved} rules={rules} />,
          glyph: "calendar",
          group: 0,
          id: "notice",
          keywords: "days ahead check out",
          label: "Check-out notice",
        },
        {
          content: <DaysAway onSaved={onSaved} rules={rules} />,
          glyph: "home",
          group: 0,
          id: "away",
          keywords: "holiday leave food discount",
          label: "Days away",
        },
        {
          content: <ReceiptSigner />,
          glyph: "document-text",
          group: 1,
          id: "receipts",
          keywords: "receipt signature name received by account department signer bill",
          label: "Receipts",
        },
        {
          content: BILL_FACTS.map(([title, note]) => <SettingRow key={title} note={note} title={title} />),
          glyph: "receipt",
          group: 1,
          id: "bills",
          keywords: "billing due reminder",
          label: "How bills work",
        },
      ]}
    />
  );
}

/** The bank balance the hostel started with, then the balance now and the owner's corrections. */
export function OpeningBalancePanel() {
  const { onSaved, rules } = useRules();

  if (!rules) {
    return null;
  }

  return (
    <>
      <section className={CARD} data-kyc="opening">
        <OpeningBalanceForm onSaved={onSaved} rules={rules} />
      </section>
      <BalanceAdjustments />
    </>
  );
}

function OpeningBalanceForm({ onSaved, rules }: SectionProps) {
  const [amount, setAmount] = useState(rules.openingBalance ? String(rules.openingBalance.amount) : "");
  const [asOf, setAsOf] = useState(rules.openingBalance?.asOf ?? "");
  const { busy, note, save } = useSaveRules(onSaved);

  return (
    <>
      <SettingRow note="Your bank balance the day you started. The statement starts from it." title="Opening balance">
        <input
          aria-label="Opening balance (Rs)"
          className={cn(INPUT, "w-36")}
          inputMode="numeric"
          onChange={(event) => setAmount(event.target.value.replace(/[^\d-]/g, ""))}
          placeholder="Rs"
          value={amount}
        />
        <input aria-label="On the day" className={cn(INPUT, "w-44")} onChange={(event) => setAsOf(event.target.value)} type="date" value={asOf} />
        <Button
          disabled={busy || !amount || !asOf}
          onClick={() => void save({ openingBalance: { amount: Number(amount), asOf } }, "Opening balance saved.")}
        >
          Save
        </Button>
      </SettingRow>
      {note}
    </>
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

/** The browser key the dashboard's hidden balance card lives under: the workspace slug in the URL. */
function balanceCardKey() {
  return `balance-card-hidden:${window.location.pathname.split("/")[1] ?? ""}`;
}
const MODES = [
  ["ADD", "Add"],
  ["REMOVE", "Remove"],
  ["SET", "Set to"],
] as const;

/**
 * The app's Home headline on the web: the statement balance now, the opening
 * balance it counts from, and the owner's Adjust. Owner only — a warden's read
 * is refused and the card is not drawn. `closable` (the dashboard) adds a
 * close button remembered in this browser per hostel workspace.
 */
export function BalanceNowCard({ closable = false }: { closable?: boolean }) {
  const workspaceHref = useWorkspaceHref();
  const resource = usePortalResource<{ adjustments: Adjustment[]; balance: number | null }>(ADJUST_ENDPOINT);
  const rules = usePortalResource<{ rules: Rules }>(ENDPOINT);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => {
    if (!closable) return false;
    try {
      return localStorage.getItem(balanceCardKey()) === "1";
    } catch {
      return false;
    }
  });

  if (!resource.data || hidden) {
    return null;
  }

  function close() {
    setHidden(true);
    try {
      localStorage.setItem(balanceCardKey(), "1");
    } catch {
      // Private mode: it simply comes back next visit.
    }
  }

  const { balance } = resource.data;
  const opening = rules.data?.rules.openingBalance ?? null;

  return (
    <section className="group flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Balance now</p>
          <p className={cn("text-2xl font-bold tabular-nums", balance !== null && balance < 0 && "text-destructive")}>
            {balance === null ? "Too long to total" : currency(balance)}
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Opening balance</p>
          {opening ? (
            <p className="text-sm font-semibold tabular-nums">
              {currency(opening.amount)}
              <span className="font-normal text-muted-foreground">
                {" "}
                on {formatHostelDate(`${opening.asOf}T00:00:00+05:45`)}
              </span>
            </p>
          ) : (
            <Link className="text-sm font-semibold text-primary hover:underline" href={workspaceHref("/hostel-admin/opening-balance")}>
              Not set — add it
            </Link>
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <Button asChild size="sm" variant="outline">
          <Link href={workspaceHref("/hostel-admin/statement")}>Statement</Link>
        </Button>
        <Button onClick={() => setOpen(true)} size="sm" variant="outline">
          Adjust balance
        </Button>
        {closable ? (
          <Button
            aria-label="Hide balance card"
            className="translate-x-1 opacity-0 transition duration-200 ease-out focus-visible:translate-x-0 focus-visible:opacity-100 group-hover:translate-x-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            onClick={close}
            size="sm"
            variant="ghost"
          >
            <X className="size-4" />
          </Button>
        ) : null}
      </div>
      {open ? (
        <AdjustBalanceDialog balance={balance} onClose={() => setOpen(false)} onDone={() => resource.refreshAsync()} />
      ) : null}
    </section>
  );
}

/**
 * The balance now as a chip for the dashboard's hostel card, so it stays on the
 * dashboard after the balance card is closed. Same cached read as the card;
 * a warden's read is refused and nothing shows.
 */
export function BalanceNowChip() {
  const workspaceHref = useWorkspaceHref();
  const resource = usePortalResource<{ adjustments: Adjustment[]; balance: number | null }>(ADJUST_ENDPOINT);
  const balance = resource.data?.balance;

  if (balance === undefined || balance === null) return null;

  return (
    <Link
      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-muted-foreground transition hover:bg-muted"
      href={workspaceHref("/hostel-admin/statement")}
    >
      Balance now
      <strong className={cn("tabular-nums text-foreground", balance < 0 && "text-destructive")}>{currency(balance)}</strong>
    </Link>
  );
}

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
    <section className={cn(CARD, "space-y-3")}>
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
    </section>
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
