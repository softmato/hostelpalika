"use client";

import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { NATIVE_CYCLE_NAMES, type NativeCycle, type NativeDue, type NativePaid, type NativeProgressKey, type NativeProgressStep, type NativeSaid, NATIVE_WORK_NAMES, type NativeWork } from "@hostel/shared/plans/native-brand";
import { type ReactNode, useState } from "react";

import { Laptop, type NativeLook, Phone } from "@/app/_components/native-screen";
import { SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { Panel } from "@/app/_components/shared-ui";
import { CheckCircle2, Circle, Download } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { downloadFile } from "@/lib/downloads/downloader";
import { cn } from "@/lib/utils";

/** What the owner's page and superadmin's both show of a client's way to live. */

export type Bill = {
  amountDue: number;
  /** Empty on a setup bill. */
  cycle: string;
  dueAt: string | null;
  inReview: boolean;
  invoiceNumber: string;
  kind: "NATIVE" | "NATIVE_SETUP";
};

export const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;
export const billName = ({ cycle, kind }: Pick<Bill, "cycle" | "kind">) => (kind === "NATIVE_SETUP" ? "Setup" : (NATIVE_CYCLE_NAMES[cycle as NativeCycle] ?? "Period"));

/** Every step with what it means. `action`: what there is to do on the one that is now. */
export function ProgressList({ action = {}, steps }: { action?: Partial<Record<NativeProgressKey, ReactNode>>; steps: NativeProgressStep[] }) {
  return (
    <ol>
      {steps.map((step, at) => (
        <li aria-current={step.state === "now" ? "step" : undefined} className="group relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 pb-5 last:pb-0" key={step.key}>
          <span aria-hidden className={cn("absolute top-8 bottom-1 left-3.5 w-px group-last:hidden", step.state === "done" ? "bg-primary/50" : "bg-border")} />
          {step.state === "done" ? (
            <CheckCircle2 aria-hidden className="size-7 text-primary" />
          ) : (
            <span aria-hidden className={cn("grid size-7 place-items-center rounded-full text-[13px] font-semibold tabular-nums", step.state === "now" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground")}>
              {at + 1}
            </span>
          )}
          <div className="min-w-0 pt-0.5">
            <p className={cn("text-[14.5px]", step.state === "now" ? "font-semibold" : "font-medium", step.state === "done" && "text-muted-foreground")}>
              {step.title}
              {step.state === "done" ? <span className="sr-only">, done</span> : null}
            </p>
            {step.state === "done" ? null : <p className="mt-0.5 max-w-[60ch] text-[13.5px] text-pretty text-muted-foreground">{step.text}</p>}
            {step.state === "now" && action[step.key] ? <div className="mt-3">{action[step.key]}</div> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

const DUE = { later: <SoftBadge tone="slate">Later</SoftBadge>, now: <SoftBadge tone="amber">Due now</SoftBadge>, paid: <SoftBadge tone="green">Paid</SoftBadge> };

/** What is paid, and when: the same list for the owner and for us. */
export function DuesList({ dues }: { dues: NativeDue[] }) {
  const begun = dues.some(({ state }) => state !== "later");

  return (
    <ul className="divide-y divide-border/60 text-[13.5px]">
      {dues.map((due) => (
        <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-3 first:pt-0 last:pb-0" key={due.key}>
          <div>
            <p className="font-medium">{due.title}</p>
            <p className="mt-0.5 text-pretty text-muted-foreground">{due.when}</p>
          </div>
          <div className="grid justify-items-end gap-1">
            <span className="font-semibold tabular-nums">{rupees(due.amount)}</span>
            {begun ? DUE[due.state] : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Facts({ of }: { of: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-border/60 text-[13.5px]">
      {of.map(([label, value]) => (
        <div className="flex justify-between gap-4 py-2" key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right font-medium break-words whitespace-pre-line">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Their name, logo and colour on our real screens. */
export function Preview({ look }: { look: NativeLook }) {
  return (
    <div className="relative px-[3%] pb-[9%]">
      <Laptop alt="Your portal on a laptop" id="admin-laptop" look={look} sizes="(min-width: 1024px) 480px, 84vw" />
      <Phone alt="Your app on a phone" className="absolute right-0 bottom-0 w-[24%]" id="resident-phone" look={look} sizes="130px" />
    </div>
  );
}

/** Our work, and what of it is ready. It ticks itself as we get it done. */
export function WorkList({ work }: { work: NativeWork[] }) {
  return (
    <ul className="grid gap-2 text-[13.5px]">
      {work.map(({ done, key }) => (
        <li className="flex items-center gap-2" key={key}>
          {done ? <CheckCircle2 aria-hidden className="size-4 shrink-0 text-primary" /> : <Circle aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
          <span className={done ? "text-muted-foreground" : "font-medium"}>{NATIVE_WORK_NAMES[key] ?? key}</span>
          {done ? <span className="text-[12.5px] text-muted-foreground">Ready</span> : null}
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 3;

/** What we wrote about the work, newest first. */
export function NewsList({ news }: { news: NativeSaid[] }) {
  const [all, setAll] = useState(false);

  return (
    <>
      <ul className="divide-y divide-border/60 text-[13.5px]">
        {(all ? news : news.slice(0, SHOWN)).map((one) => (
          <li className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0" key={one.at}>
            <span className="min-w-0 whitespace-pre-line">{one.text}</span>
            <time className="shrink-0 text-[12.5px] text-muted-foreground" dateTime={one.at}>{formatHostelDate(one.at)}</time>
          </li>
        ))}
      </ul>
      {news.length > SHOWN && !all ? <Button className="mt-1 -ml-2" onClick={() => setAll(true)} size="sm" variant="ghost">Show all {news.length}</Button> : null}
    </>
  );
}

/** Every bill, paid or not, in one list, with its papers. `documents`: where the PDFs are for this reader. */
export function PaymentsPanel({ bills, children, documents, payments }: { bills: Bill[]; children?: ReactNode; documents: string; payments: NativePaid[] }) {
  if (!bills.length && !payments.length) return null;
  const paper = (kind: "invoice" | "receipt", number: string) => (
    <Button
      onClick={() => void downloadFile({ fileName: `${number.replace(/\//g, "-")}.pdf`, label: kind === "invoice" ? "Bill" : "Receipt", mimeType: "application/pdf", url: `${documents}/${kind}/${encodeURIComponent(number)}` })}
      size="sm"
      variant="outline"
    >
      <Download className="size-3.5" /> {kind === "invoice" ? "Bill" : "Receipt"}
    </Button>
  );
  const row = (key: string, name: string, amount: number, note: string, badge: ReactNode, papers: ReactNode) => (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0" key={key}>
      <div className="min-w-0 flex-1 basis-44 text-[13.5px]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold tabular-nums">{name}, {rupees(amount)} {badge}</p>
        <p className="text-muted-foreground">{note}</p>
      </div>
      <div className="flex gap-2">{papers}</div>
    </li>
  );

  return (
    <Panel title="Payments">
      <ul className="divide-y divide-border/60">
        {bills.map((bill) =>
          row(
            bill.invoiceNumber,
            billName(bill),
            bill.amountDue,
            bill.dueAt ? `Pay by ${formatHostelDate(bill.dueAt)}` : bill.invoiceNumber,
            <SoftBadge tone={bill.inReview ? "blue" : "amber"}>{bill.inReview ? "Being checked" : "Not paid"}</SoftBadge>,
            paper("invoice", bill.invoiceNumber),
          ),
        )}
        {payments.map((paid, at) =>
          row(
            `${paid.invoiceNumber} ${at}`,
            billName(paid),
            paid.amount,
            paid.paidAt ? formatHostelDate(paid.paidAt) : paid.invoiceNumber,
            <SoftBadge tone="green">Paid</SoftBadge>,
            <>{paper("invoice", paid.invoiceNumber)}{paid.receiptNumber ? paper("receipt", paid.receiptNumber) : null}</>,
          ),
        )}
      </ul>
      {children}
    </Panel>
  );
}
