"use client";

import { openDocument } from "@/components/document-viewer";
import { billTitle } from "@hostel/shared/constants/bill-title";
import {
  CircleAlert,
  Download,
  Loader2,
  ReceiptText,
  Upload,
  WalletCards,
} from "@/components/icons";
import { memo, type ReactNode, useCallback, useMemo, useState } from "react";

import { currency, EmptyState } from "@/app/_components/shared-ui";
import { FilterButton, FilterChoice } from "@/components/filter-panel";
import { Button } from "@/components/ui/button";
import { ResidentClaimForm } from "@/app/_components/resident-claim-form";
import { ResidentPayInvoicePanel, SHOWN_ONLINE_GATEWAYS } from "@/app/_components/resident-pay-invoice-panel";
import { MethodIcon, methodLabel, type PayMethod } from "@/app/_components/payment-method-ui";
import { WalletMark } from "@/components/wallet-mark";
import { dayMonthYear, dayMonthYearBs, monthLabel } from "@/lib/format-month";
import { bsPeriodOf } from "@hostel/shared/calendar/bs";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { downloadFile } from "@/lib/downloads/downloader";
import { residentEndpoints } from "@/lib/resident-endpoints";
import {
  AmountCard,
  CardSkeletons,
  SectionTitle,
  ShareBar,
  titleCase,
} from "./daily-portal-ui";
import { CodeChip } from "./resident-offer-program";
import { type Payment, type PaymentProof, Message } from "./resident-shared";
import {
  EmptyInline,
  PortalPageHeader,
  RoleButton,
  SectionCard,
  SoftBadge,
  statusToneFromLabel,
} from "./portal-dashboard-ui";

/**
 * The resident's fee and payment screen (target §11.1, §11.2).
 *
 * Rebuilt around a single question — *what do I owe right now, and how do I pay
 * it* — because that is the only reason this page gets opened. Everything else
 * is history, and history belongs below the fold.
 *
 * Three things drive the layout:
 *
 * - **One card, one number, one button.** The total owed with how late it is, and
 *   a Pay button that names the bill it settles. Under it, three small facts: which
 *   bill is first, how it can be paid, and the code to write. The list below is a
 *   record, not a to-do list.
 * - **The claim form is a step, not a sidebar.** It only appears once they say
 *   they have paid, and it lives in `resident-claim-form.tsx` — it grew a
 *   reference-code check, a per-method guide to finding a transaction id and the
 *   two instant rejections (§11.3), none of which is about this list of months.
 * - **Months are written out.** "2026-07" was on every row of a rent statement.
 */

/**
 * What an open invoice sorts by, when the point is "which have I owed longest".
 *
 * Not `month`, because not every invoice has one. A one-off belongs to no
 * period — the joining bill is the one every hostel raises, and it arrives
 * before the resident's first month of rent exists — so its `month` is null,
 * and calling `localeCompare` on it threw before the page rendered a row.
 *
 * A one-off is placed by its due date instead, converted to the same Bikram
 * Sambat period key so the two kinds compare as one sequence rather than by
 * two different rulers. An invoice with neither sorts first: nothing else is
 * known about it, and an unplaceable open bill is better in front of the
 * resident than buried under six months of rent.
 */
function openOrder(payment: Payment): string {
  if (payment.month) {
    return payment.month;
  }

  const due = payment.dueDate ? new Date(payment.dueDate) : null;

  return due && !Number.isNaN(due.getTime()) ? bsPeriodOf(due) : "";
}

/** The bill's name: its month, or what a one-off charges for ("Joining charges"). */
const titleOf = (payment: Payment) => billTitle({ lines: payment.lines, period: payment.month }, monthLabel);

/** The hostel's ways to pay, as the logos the resident knows. */
function PayWith({ methods }: { methods: PayMethod[] }) {
  // One logo each: a hostel can list two banks or two eSewa ids.
  const shown = [...new Map(methods.map((method) => [methodLabel(method), method])).entries()];

  if (shown.length === 0) return null;

  return (
    <Fact label="Pay with">
      <span className="flex flex-wrap gap-1.5">
        {shown.map(([label, method]) => (
          <span aria-label={label} key={label} role="img" title={label}>
            <MethodIcon method={method} size={28} />
          </span>
        ))}
      </span>
    </Fact>
  );
}

function Fact({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-[12.5px] text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function DuesCard({
  credit,
  onClaim,
  onPay,
  openCount,
  payment,
  pendingClaim,
  rejectedClaim,
  total,
}: {
  credit: number;
  onClaim: () => void;
  onPay: () => void;
  openCount: number;
  /** The bill Pay settles: the one owed longest. */
  payment: Payment;
  pendingClaim: PaymentProof | undefined;
  /**
   * The hostel's last rejection for this bill, and only when nothing is
   * pending — a resident who has already re-submitted is waiting again, so
   * leading with the old rejection would tell them to act twice.
   */
  rejectedClaim: PaymentProof | undefined;
  total: number;
}) {
  const outstanding = Math.max(payment.dueAmount - payment.paidAmount, 0);
  // The pay dialog reads the same request, so it opens at once.
  const ways = usePortalResource<{ methods: PayMethod[]; usable: boolean }>(
    residentEndpoints.payInstructions(payment.id),
    { errorMessage: "Could not load payment instructions." },
  );
  const methods = (ways.data?.usable ? ways.data.methods : []).filter(
    (method) => method.kind !== "GATEWAY" || SHOWN_ONLINE_GATEWAYS.includes(method.provider),
  );
  // Online payment sends its own receipt, so there is no proof to send and no code to write.
  const byHand = ways.state !== "loading" && !methods.some((method) => method.kind === "GATEWAY");

  return (
    <AmountCard
      action={
        <div className="flex w-full gap-2 sm:w-auto">
          {byHand ? (
            <Button className="h-11 flex-1 gap-2 rounded-lg px-4 sm:flex-none" onClick={onClaim} type="button" variant="outline">
              <Upload className="size-4" />
              I&apos;ve paid
            </Button>
          ) : null}
          {/* The figure is on the button because it is one bill's, not the total beside it. */}
          <RoleButton className="h-11 flex-1 px-5 text-[14px] sm:flex-none" onClick={onPay} tone="team">
            <WalletCards className="size-4" />
            Pay {currency(outstanding)}
          </RoleButton>
        </div>
      }
      amount={total}
      dueDate={payment.dueDate}
      label="You owe"
      /* Credit is told before the amount confuses them: a credit silently
         shrinking next month's bill is an unanswerable support question. */
      note={[openCount > 1 ? `${openCount} unpaid bills` : null, credit > 0 ? `${currency(credit)} credit applies` : null]
        .filter(Boolean)
        .join(" · ")}
    >
      {/* A resident who has already submitted and sees an unchanged card is the
          one most likely to pay twice. */}
      {pendingClaim ? (
        <p className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
          {pendingClaim.method ? (
            <WalletMark name={pendingClaim.method} size={22} />
          ) : (
            <Loader2 className="size-4 shrink-0 animate-spin" />
          )}
          {currency(pendingClaim.amount)} sent — your hostel is checking it. No need to pay again.
        </p>
      ) : null}

      {/* A rejection the resident is never shown is worse than no claim at all:
          they believe the month is handled, the hostel believes they were told,
          and the invoice quietly goes overdue between them. The sentence names
          the number still owed, because a bare "still due" reads as everything. */}
      {rejectedClaim ? (
        <div className="rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          <p className="flex items-center gap-2 font-semibold">
            {rejectedClaim.method ? (
              <WalletMark name={rejectedClaim.method} size={22} />
            ) : (
              <CircleAlert className="size-4 shrink-0" />
            )}
            {currency(rejectedClaim.amount)} was not accepted. {currency(outstanding)} is still to pay.
          </p>
          {rejectedClaim.rejectionReason ? (
            <p className="mt-1 pl-6">Reason: {rejectedClaim.rejectionReason}</p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 border-t border-border/70 pt-5 sm:grid-cols-3">
        <Fact label={openCount > 1 ? "Pay this first" : "This bill"}>
          <p className="text-[14px] font-semibold text-foreground">{titleOf(payment)}</p>
          {/* *Where did my payment go*: every part-paid bill raises it, and this answers it. */}
          {payment.paidAmount > 0 ? (
            <p className="text-[12.5px] text-muted-foreground tabular-nums">
              {currency(payment.paidAmount)} of {currency(payment.dueAmount)} paid
            </p>
          ) : null}
        </Fact>
        <PayWith methods={methods} />
        {/* The commonest way to miss the Offer Program is to pay from a banking
            app having never seen the code. */}
        {byHand && payment.referenceCode ? (
          <Fact label="Write in payment remarks">
            <CodeChip code={payment.referenceCode} />
          </Fact>
        ) : null}
      </div>
    </AmountCard>
  );
}

export const ResidentPaymentsPageContent = memo(function ResidentPaymentsPageContent() {
  const [actionMessage, setActionMessage] = useState("");
  const [statusTab, setStatusTab] = useState("ALL");
  // Which invoice the resident is being told how to pay (item 3.3). "" closes
  // the panel; the same id binds the claim form, so the two halves of "pay this
  // month" cannot drift onto different invoices.
  const [payingInvoiceId, setPayingInvoiceId] = useState("");
  /**
   * The invoice the claim form is open for — the row itself, not its id.
   *
   * It was an id, resolved against `payments` on every render, with the form
   * rendered only when `payments.find(...)` matched. That made a half-filled
   * form the property of a background refresh: `payments` is a cached query that
   * any realtime invalidation re-fetches, and a single response that does not
   * carry this row unmounts the modal — with the resident's uploaded receipt and
   * typed transaction id inside it. From where they sit the screen closes by
   * itself, mid-upload, for no reason they can see.
   *
   * Holding the row means the form closes when the resident closes it and at no
   * other time. The figures are a snapshot of the moment they opened it, which
   * is what a form about "what you owe for July" wants anyway — an outstanding
   * total that changes underneath a part-filled claim is its own bug.
   */
  const [claimInvoice, setClaimInvoice] = useState<Payment | null>(null);
  const [downloading, setDownloading] = useState(false);
  const invalidate = useInvalidateResources();

  // Since item 2.8 the resident reads invoices and their own claims. `claims`
  // are `PaymentEvent` rows, which is why a claim knows its `invoiceId` rather
  // than a `paymentId`.
  const paymentsResource = usePortalResource<{
    claims: PaymentProof[];
    credit: number;
    invoices: Payment[];
  }>(residentEndpoints.payments, { errorMessage: "Could not load payments." });

  const payments = useMemo(
    () => paymentsResource.data?.invoices ?? [],
    [paymentsResource.data],
  );
  const proofs = useMemo(
    () => paymentsResource.data?.claims ?? [],
    [paymentsResource.data],
  );
  const credit = paymentsResource.data?.credit ?? 0;
  const state = paymentsResource.state;
  const message = actionMessage || paymentsResource.message;

  // Keyed by status, not last-one-wins. The API returns every claim a resident
  // has ever filed — pending, settled *and* rejected — so a single map keyed by
  // invoice handed the screen whichever claim happened to come last, and the
  // focus card then rendered "your hostel is checking it" for a claim that had
  // already been rejected. A month can also carry both: rejected, then
  // re-submitted, in which case pending is the state that matters.
  const pendingProofByPaymentId = useMemo(
    () =>
      new Map(
        proofs
          .filter((proof) => proof.status === "PENDING")
          .map((proof) => [proof.invoiceId, proof]),
      ),
    [proofs],
  );
  const rejectedProofByPaymentId = useMemo(
    () =>
      new Map(
        proofs
          .filter((proof) => proof.status === "REJECTED")
          .map((proof) => [proof.invoiceId, proof]),
      ),
    [proofs],
  );

  const stats = useMemo(() => {
    const paid = payments.filter((p) => p.status === "PAID").length;
    const unpaid = payments.filter((p) => p.status === "UNPAID").length;
    const partial = payments.filter((p) => p.status === "PARTIAL").length;
    const overdue = payments.filter((p) => p.status === "OVERDUE").length;
    const totalDue = payments.reduce(
      (sum, p) => sum + Math.max(0, p.dueAmount - p.paidAmount),
      0,
    );
    // Overdue first, then the earliest open month — the one they owe longest is
    // the one that should be in front of them.
    const open = payments
      .filter(
        (p) =>
          p.status === "UNPAID" || p.status === "OVERDUE" || p.status === "PARTIAL",
      )
      .sort((left, right) => openOrder(left).localeCompare(openOrder(right)));

    return {
      nextDue: open.find((p) => p.status === "OVERDUE") ?? open[0],
      openCount: open.length,
      overdue,
      paid,
      partial,
      totalDue,
      unpaid,
    };
  }, [payments]);

  const claimOutstanding = claimInvoice
    ? Math.max(claimInvoice.dueAmount - claimInvoice.paidAmount, 0)
    : 0;

  /**
   * Through the global downloader, which is where the fetch-blob-anchor dance
   * this used to do by hand now lives — with a progress row in the toaster on
   * top, because a statement PDF is generated server-side and the wait is long
   * enough to look like nothing happened.
   *
   * Still not a plain link, for the original reason: an `<a href>` navigates the
   * resident to a JSON error body when the generation fails.
   */
  const handleStatement = useCallback(async () => {
    setDownloading(true);

    const outcome = await downloadFile({
      fileName: "statement.pdf",
      label: "Your statement",
      mimeType: "application/pdf",
      scope: "resident-payments",
      url: residentEndpoints.statementPdf,
    });

    // The toaster already reported it; this keeps the page's own line in step
    // for anyone reading the panel rather than the corner.
    setActionMessage(outcome.ok ? "" : outcome.error);
    setDownloading(false);
  }, []);

  const filteredPayments = useMemo(() => {
    if (statusTab === "ALL") return payments;
    return payments.filter((p) => p.status === statusTab);
  }, [payments, statusTab]);

  const openClaimFor = useCallback((invoice: Payment) => {
    setClaimInvoice(invoice);
    setPayingInvoiceId("");
  }, []);

  return (
    <div className="mx-auto max-w-[1100px] space-y-5">
      <PortalPageHeader
        actions={
          <Button
            className="h-9 gap-2 rounded-xl"
            disabled={downloading}
            onClick={handleStatement}
            type="button"
            variant="outline"
          >
            <Download className="size-4" />
            {downloading ? "Preparing…" : "Statement"}
          </Button>
        }
        description="What you owe and every month you have paid."
        title="Fees & Payments"
      />
      <Message value={message} />

      {state === "loading" ? <CardSkeletons count={3} /> : null}
      {state === "error" ? <EmptyState label="Payments could not be loaded." /> : null}

      {/* ── The one thing this page is for ─────────────────────────────── */}
      {state === "ready" && stats.nextDue ? (
        <DuesCard
          credit={credit}
          onClaim={() => openClaimFor(stats.nextDue!)}
          onPay={() => {
            setPayingInvoiceId(stats.nextDue!.id);
            setClaimInvoice(null);
          }}
          openCount={stats.openCount}
          payment={stats.nextDue}
          pendingClaim={pendingProofByPaymentId.get(stats.nextDue.id)}
          rejectedClaim={
            pendingProofByPaymentId.has(stats.nextDue.id)
              ? undefined
              : rejectedProofByPaymentId.get(stats.nextDue.id)
          }
          total={stats.totalDue}
        />
      ) : null}

      {state === "ready" && !stats.nextDue ? (
        <AmountCard
          amount={0}
          label="Nothing outstanding"
          note={credit > 0 ? `${currency(credit)} credit for your next bill.` : "Every bill so far is paid."}
        />
      ) : null}

      {payingInvoiceId ? (
        <ResidentPayInvoicePanel
          invoiceId={payingInvoiceId}
          onClose={() => setPayingInvoiceId("")}
        />
      ) : null}

      {/* ── The claim form, only once they say they have paid (§11.2) ──── */}
      {claimInvoice ? (
        <ResidentClaimForm
          // Remounted per invoice, so a half-filled upload for July cannot be
          // submitted against August and a rejection card does not survive the
          // move to another month.
          key={claimInvoice.id}
          invoiceId={claimInvoice.id}
          month={claimInvoice.month}
          onCancel={() => setClaimInvoice(null)}
          onSubmitted={(note) => {
            setClaimInvoice(null);
            setActionMessage(note);
            invalidate(residentEndpoints.payments, residentEndpoints.dashboard);
          }}
          outstanding={claimOutstanding}
        />
      ) : null}

      {/* ── Everything else: the record ─────────────────────────────────── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle>
            History
            {payments.length > 0 ? (
              <span className="ml-2 text-[13px] font-normal text-muted-foreground">
                {stats.paid} of {payments.length} paid
              </span>
            ) : null}
          </SectionTitle>
          <FilterButton active={statusTab === "ALL" ? 0 : 1} onClear={() => setStatusTab("ALL")}>
            <FilterChoice
              label="Status"
              onChange={setStatusTab}
              options={[
                { label: `All ${payments.length}`, value: "ALL" },
                { label: `Paid ${stats.paid}`, value: "PAID" },
                { label: `Unpaid ${stats.unpaid}`, value: "UNPAID" },
                { label: `Partial ${stats.partial}`, value: "PARTIAL" },
                { label: `Overdue ${stats.overdue}`, value: "OVERDUE" },
              ]}
              value={statusTab}
            />
          </FilterButton>
        </div>

        <SectionCard>
          {state === "ready" && filteredPayments.length === 0 ? (
            <EmptyInline label="No months in this filter." />
          ) : null}
          <div className="divide-y divide-border/60">
            {filteredPayments.map((payment) => {
              const awaitingReview = pendingProofByPaymentId.has(payment.id);
              const isOpen =
                payment.status === "UNPAID" ||
                payment.status === "OVERDUE" ||
                payment.status === "PARTIAL";
              const remaining = Math.max(payment.dueAmount - payment.paidAmount, 0);
              const receipts = payment.receipts ?? [];

              return (
                <div
                  className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 md:flex-row md:items-center md:gap-5"
                  key={payment.id}
                >
                  <div className="flex min-w-0 items-center gap-3 md:w-56 md:shrink-0">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
                      <ReceiptText className="size-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-foreground">
                        {titleOf(payment)}
                      </p>
                      <p className="truncate text-[12px] text-muted-foreground">
                        Due {dayMonthYearBs(payment.dueDate) || dayMonthYear(payment.dueDate)}
                      </p>
                    </div>
                  </div>

                  {/* Billed, received *and* still to pay: on the part-paid month
                      that subtraction is what they came here for. */}
                  <ShareBar
                    className="min-w-0 flex-1"
                    label={
                      remaining > 0
                        ? `${currency(payment.paidAmount)} of ${currency(payment.dueAmount)} · ${currency(remaining)} left`
                        : `${currency(payment.dueAmount)} paid`
                    }
                    total={payment.dueAmount}
                    tone={payment.status === "OVERDUE" ? "wrong" : "brand"}
                    value={payment.paidAmount}
                  />

                  <div className="flex flex-wrap items-center gap-1.5 md:w-64 md:shrink-0 md:justify-end">
                    <SoftBadge tone={awaitingReview ? "amber" : statusToneFromLabel(payment.status)}>
                      {awaitingReview ? "Awaiting review" : titleCase(payment.status)}
                    </SoftBadge>
                    {/* One chip per receipt, each with its own amount: a month
                        paid in two goes has two receipts, and the amount is
                        what tells them apart. */}
                    {receipts.map((receipt) => (
                      <button
                        className="inline-flex items-center gap-1 rounded-full bg-role-team-soft px-2 py-0.5 text-[10.5px] font-semibold text-role-team transition hover:bg-role-team/15"
                        key={receipt.id}
                        onClick={() =>
                          openDocument({
                            fileName: `${receipt.number}.pdf`,
                            title: `Receipt · ${receipt.number}`,
                            url: residentEndpoints.receiptPdf(receipt.id),
                          })
                        }
                        title={receipt.number}
                        type="button"
                      >
                        <ReceiptText className="size-3" />
                        Receipt {currency(receipt.amount)}
                      </button>
                    ))}
                    {/* A part-paid month keeps both: its receipts and the way
                        to settle the rest. */}
                    {isOpen ? (
                      <button
                        className="h-8 rounded-lg bg-foreground px-3 text-[12.5px] font-semibold text-background transition hover:opacity-85"
                        onClick={() => {
                          setPayingInvoiceId(payment.id);
                          setClaimInvoice(null);
                        }}
                        title={receipts.length > 0 ? "Paying the rest adds another receipt." : undefined}
                        type="button"
                      >
                        {receipts.length > 0 ? "Pay the rest" : "Pay"}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      </div>
    </div>
  );
});
