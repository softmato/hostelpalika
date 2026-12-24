"use client";

import dynamic from "next/dynamic";
import {
  ArrowUpCircle,
  CalendarClock,
  Download,
  FileText,
  LayoutList,
  Loader2,
  Receipt,
  RefreshCw,
} from "@/components/icons";
import { useEffect, useState } from "react";

import { hereUrl } from "@hostel/shared/brand/our-hosts";
import { formatBsAdDate } from "@hostel/shared/calendar/bs";
import { addonsExtra } from "@hostel/shared/plans/addons";
import { billingCycles, cycleMonths, cycleTotal, getPlan, planRank, type BillingCycle } from "@hostel/shared/plans/catalog";
import { lifetimeOfferFor, lifetimeWindow } from "@hostel/shared/plans/lifetime";

import { CheckoutHandoffButton, useCheckoutHandoff } from "@/app/_components/checkout-handoff";
import { useConfirm } from "@/app/_components/confirm-dialog";
import { HostelFreeMonthCard } from "@/app/_components/hostel-free-month-card";
import { LifetimeDeal, useLifetimeAvailability } from "@/app/_components/lifetime-deal";
import { PayPlanButton, PayPlanPanel } from "@/app/_components/hostel-admin-pay-plan";
import { PlanAddonsPanel } from "@/app/_components/plan-addons";
import { PlanMark } from "@/app/_components/plan-mark";
import { BillingToggle, PlanCards, type PlanBuy } from "@/app/_components/plans-cards";
import { PortalPageHeader } from "@/app/_components/portal-dashboard-ui";
import { useSiteConfig } from "@/components/site-config-provider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { downloadFile } from "@/lib/downloads/downloader";
import { useInvalidateResources } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";
import type {
  BillingHistory,
  BillingInvoiceRow,
  BillingPaymentRow,
  BillingPlan,
  PlanAddonRow,
} from "@/lib/billing/billing.types";

const NativeBills = dynamic(() => import("./native-branding-panel").then((all) => all.NativeBills), { ssr: false });

/**
 * The hostel's own plan paperwork: what was billed, what was paid, and the
 * document behind each line.
 *
 * ## Two numbers on every row, and that is deliberate
 *
 * `SUB-0001-4F2A` is ours — the reference our emails quote and the one support
 * will be asked about. The other is what is *printed on the document*:
 * `INV-2083/84-000010` when Softmato raised it, `HH-INV-2083/84-000012` when
 * we did. The printed one leads, because it is what the owner is reading off
 * their copy; ours sits beside it, because showing one and hiding the other
 * guarantees the reader is looking for the one we hid.
 *
 * ## The download is a route on this app, not a link to Softmato
 *
 * Their document URL needs our client secret in a header. Sending the owner
 * there would be handing them a 401, and putting the secret in the browser to
 * fix that would publish it. So the button points at our own endpoint, which
 * checks the reader owns the hostel and then streams the bytes.
 *
 * ## Every settled row has a document now
 *
 * This screen used to say "document not raised yet" on an invoice Softmato had
 * not managed to raise, and "no gateway document" on a cash payment. Neither
 * state exists any more: when Softmato cannot be reached we issue the paper
 * ourselves, and a cash payment gets our receipt rather than nothing, because
 * money that was genuinely handed over deserves a document saying so.
 *
 * What still has no document is a payment that has not **settled** — and that
 * is not a gap. A receipt asserts that a sum was received, and one for money
 * still in flight would be a document stating something that may never be true.
 */

const STATUS_TONE: Record<string, string> = {
  OPEN: "border-warning/40 bg-warning/10 text-warning",
  PAID: "border-success/40 bg-success/10 text-success",
  PARTIAL: "border-warning/40 bg-warning/10 text-warning",
  "IN REVIEW": "border-warning/40 bg-warning/10 text-warning",
  PENDING: "border-border bg-muted/40 text-muted-foreground",
  SETTLED: "border-success/40 bg-success/10 text-success",
  VOID: "border-border bg-muted/40 text-muted-foreground",
};

const rupees = (value: number) => `NPR ${value.toLocaleString("en-IN")}`;

/**
 * The download is a fetch, not a link.
 *
 * The document route authenticates the reader and streams bytes; a plain
 * `<a href>` would send the browser off without the session this portal keeps
 * in memory, and the owner would get a login page where they expected a PDF.
 * `downloadFile` carries the credentials, shows the transfer in the global
 * toaster and never throws — the same path every other file in this portal
 * takes.
 */
function grabDocument(url: string, number: string, label: string) {
  void downloadFile({
    fileName: `${number.replace(/\//g, "-")}.pdf`,
    label,
    mimeType: "application/pdf",
    url: hereUrl(url),
  });
}

// The platform's calendar is Bikram Sambat.
const shortDate = (value: string | null) => (value ? formatBsAdDate(new Date(value)) || "—" : "—");

export function HostelAdminBillingPageContent() {
  const [history, setHistory] = useState<BillingHistory | null>(null);
  const [addons, setAddons] = useState<PlanAddonRow[]>([]);
  const [hostelCode, setHostelCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  // Bumped after a renewal is raised, so the plan card and invoices re-read.
  const [version, setVersion] = useState(0);
  const invalidate = useInvalidateResources();
  const { plans: catalog } = useSiteConfig();
  const plan = history?.plan ?? null;
  // A running plan owes nothing: its open invoice is paying early, so no due line and no pay banner.
  const running = Boolean(plan && isRunning(plan));

  // The plan card, the add-ons and the invoices all read the same bill.
  function reload() {
    setVersion((current) => current + 1);
    invalidate("/api/v1/hostel-admin/billing/pay-instructions");
  }

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const result = await browserApi<{ addons?: PlanAddonRow[]; history: BillingHistory; hostelCode?: string }>(
          "/api/v1/hostel-admin/billing",
        );

        if (!cancelled) {
          setHistory(result.history);
          setAddons(result.addons ?? []);
          setHostelCode(result.hostelCode ?? "");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load billing.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [version]);

  return (
    <div className="mx-auto max-w-[1448px] space-y-5">
      <PortalPageHeader
        actions={
          hostelCode ? (
            <p className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-muted-foreground ring-1 ring-white/10">
              Hostel ID
              <strong className="select-all font-mono text-[13px] text-foreground">{hostelCode}</strong>
            </p>
          ) : null
        }
        description="Plan invoices and receipts, all downloadable."
        title="Plan billing"
      />



      {error ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading your billing history.
        </p>
      ) : null}

      <NativeBills />

      <HostelFreeMonthCard showBillingLink={false} />

      {plan ? (
        <PlanCard addons={heldAddons(addons)} onRaised={reload} plan={plan} sold={addons.map((addon) => addon.slug)} />
      ) : null}

      {/*
        Only speaks when a payment proof is already in review; the Pay button
        itself sits in the plan card above, with the plan's other actions.
      */}
      {running ? null : <PayPlanPanel />}

      <PlanAddonsPanel addons={addons} due={running ? (plan?.amountDue ?? 0) : 0} onChanged={reload} />

      {history ? (
        <>
          <Panel
            empty="No plan invoice has been raised for this hostel yet."
            icon={<FileText className="size-4" />}
            title="Invoices"
          >
            {history.invoices.map((invoice) => (
              <InvoiceRow
                invoice={invoice}
                key={invoice.invoiceNumber}
                payEarly={running}
                rank={planRank(catalog, invoice.planId ?? "")}
              />
            ))}
          </Panel>

          <Panel
            empty="No payment has been received yet."
            icon={<Receipt className="size-4" />}
            title="Receipts"
          >
            {history.payments.map((payment, index) => (
              <PaymentRow
                key={payment.printedNumber ?? payment.receiptNumber ?? index}
                payment={payment}
              />
            ))}
          </Panel>
        </>
      ) : null}
    </div>
  );
}

/**
 * The plan, and how long is left on it.
 *
 * First on the page because it is the only thing here an owner opens this
 * screen to *decide* something about. The invoice list below is a record; this
 * is the question "am I about to lose the app".
 *
 * ## Days, and the date underneath it
 *
 * Both, and neither on its own. "17 days left" is what makes an owner act and
 * is useless for arranging a payment; "ends 14 December" is what they need to
 * put in a diary and does not convey urgency. The count leads and the date
 * qualifies it.
 *
 * The number is computed on the server (`daysUntil`) so the app and this screen
 * cannot disagree about a part-day. Rendering it here from `currentPeriodEnd`
 * would have put a second implementation of the same rounding in the browser.
 *
 * ## The tone changes once, and late
 *
 * Amber inside a fortnight, and never red. A plan approaching renewal is not a
 * fault — it is the product working — and a hostel that has paid us every year
 * does not need its billing screen shouting at it. Zero days is the state that
 * has actually gone wrong, and it says so in words rather than by turning a
 * card a colour.
 */
/** ACTIVE and not run out: the state in which an open invoice is paying early, not owing. */
function isRunning(plan: BillingPlan) {
  return plan.status === "ACTIVE" && (plan.lifetime || plan.daysRemaining === null || plan.daysRemaining > 0);
}

/** The add-ons switched on, as a checkout sends them. */
function heldAddons(addons: PlanAddonRow[]) {
  return addons.filter((addon) => addon.on && addon.state !== "included").map((addon) => addon.slug);
}

/** Inside this many days, the card offers to pay for the next period. */
const RENEW_WITHIN_DAYS = 7;

async function raiseRenewal(planId: string, cycle: string) {
  const result = await browserApi<{ reused: boolean }>("/api/v1/hostel-admin/billing/renew", {
    body: JSON.stringify({ cycle, planId }),
    method: "POST",
  });

  toast.success({
    description: result.reused
      ? "You already have an open plan invoice — pay that one below."
      : "Pay it below. Your plan is extended the moment it is paid.",
    title: result.reused ? "Invoice already open" : "Invoice ready",
  });
}

function failed(error: unknown) {
  toast.error({
    description: error instanceof Error ? error.message : "Try again.",
    title: "Could not raise the invoice",
  });
}

/**
 * The bigger plans, priced at the chosen cycle. Paying one switches the hostel
 * onto it and adds that cycle after the period already paid for.
 */
function UpgradeDialog({
  addons,
  current,
  cycle: initialCycle,
  onClose,
  onRaised,
}: {
  /** Add-ons the bill will carry, so the price beside each plan is the bill's. */
  addons: string[];
  current: string;
  cycle: string | null;
  onClose: () => void;
  onRaised: () => void;
}) {
  const { plans: catalog } = useSiteConfig();
  const [cycle, setCycle] = useState<BillingCycle>(
    (["monthly", "halfYearly", "annual"] as const).find((id) => id === initialCycle) ?? "monthly",
  );
  const [busy, setBusy] = useState("");
  const higher = catalog.plans.filter(
    (plan) => planRank(catalog, plan.id) > planRank(catalog, current),
  );

  async function choose(planId: string) {
    setBusy(planId);

    try {
      await raiseRenewal(planId, cycle);
      onRaised();
      onClose();
    } catch (error) {
      failed(error);
    } finally {
      setBusy("");
    }
  }

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Upgrade your plan</DialogTitle>
          <DialogDescription>
            The new plan starts when it is paid, and its time is added after your current period.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {billingCycles(catalog).map((option) => (
            <button
              className={cn(
                "rounded-md py-1.5 text-xs font-semibold transition",
                cycle === option.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
              )}
              key={option.id}
              onClick={() => setCycle(option.id)}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>
        <ul className="space-y-2">
          {higher.map((plan) => (
            <li
              className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"
              key={plan.id}
            >
              <div className="min-w-0">
                <p className="font-semibold text-foreground">{plan.name}</p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {rupees(cycleTotal(plan, cycle) + addonsExtra(catalog, plan.id, addons, cycleMonths(cycle)))}
                </p>
              </div>
              <button
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-brand-teal px-3 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-60"
                disabled={Boolean(busy)}
                onClick={() => void choose(plan.id)}
                type="button"
              >
                {busy === plan.id ? <Loader2 className="size-3.5 animate-spin" /> : null}
                Choose
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** An unpaid plan invoice the owner raised, and nothing paid on it: theirs to withdraw. */
function cancellable(plan: BillingPlan) {
  return plan.amountDue > 0 && plan.amountPaid <= 0 && !plan.lifetime;
}

/**
 * Withdraws the open plan invoice so another plan can be bought. The server
 * refuses when money or a proof is on it, or our team raised it, and says why.
 */
function CancelInvoiceButton({ onCancelled }: { onCancelled: () => void }) {
  const { confirm, confirmDialog } = useConfirm();
  const [busy, setBusy] = useState(false);

  async function cancel() {
    const ok = await confirm({
      actionLabel: "Cancel invoice",
      cancelLabel: "Keep it",
      description: "Nothing will be owed on it, and you can buy any plan.",
      title: "Cancel this invoice?",
      tone: "destructive",
    });

    if (!ok) return;
    setBusy(true);

    try {
      await browserApi("/api/v1/hostel-admin/billing/cancel-invoice", { method: "POST" });
      toast.success({ description: "Choose the plan you want.", title: "Invoice cancelled" });
      onCancelled();
    } catch (error) {
      toast.error({
        description: error instanceof Error ? error.message : "Try again.",
        title: "Could not cancel the invoice",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-bold text-destructive transition hover:border-destructive/40 disabled:opacity-60"
        disabled={busy}
        onClick={() => void cancel()}
        type="button"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
        Cancel invoice
      </button>
      {confirmDialog}
    </>
  );
}

/**
 * The `/plans-pricing` cards, opened over the bill. A card's button raises the
 * plan invoice and goes straight to Softmato checkout, so the owner buys here
 * instead of comparing on the public page and finding their way back. The
 * server takes the same plan or a bigger one; anything else is shown, disabled,
 * with the reason on its button.
 */
function PlansDialog({
  addons,
  onClose,
  onRaised,
  plan,
  sold,
}: {
  addons: string[];
  onClose: () => void;
  onRaised: () => void;
  plan: BillingPlan;
  /** The add-ons this hostel may buy: Native Branding already includes one of them. */
  sold: string[];
}) {
  const { identity, lifetime, plans } = useSiteConfig();
  const catalog = {
    ...plans,
    services: plans.services.map((service) => (sold.includes(service.slug) ? service : { ...service, addonYearly: 0 })),
  };
  const [cycle, setCycle] = useState<BillingCycle>(
    (["monthly", "halfYearly", "annual"] as const).find((id) => id === plan.cycle) ?? "annual",
  );
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState<"standard" | "lifetime">("standard");
  const { availability } = useLifetimeAvailability();
  // The same test the public page uses: on sale, with a plan to sell. A lifetime
  // hostel has nothing left to buy, so it never sees the tab.
  const lifetimeOpen =
    !plan.lifetime &&
    lifetimeWindow(lifetime) === "open" &&
    lifetime.offers.some((offer) => getPlan(catalog, offer.planId) && lifetimeOfferFor(lifetime, offer.planId));
  const shown = lifetimeOpen ? tab : "standard";
  // Hidden, not unmounted, while the checkout overlay runs: a modal dialog
  // would block clicks on that overlay's Retry and Close.
  const [away, setAway] = useState(false);
  const handoff = useCheckoutHandoff();
  const current = plan.planId ?? "";

  async function buy(planId: string, picked: string[]) {
    setBusy(planId);

    try {
      const result = await browserApi<{ reused: boolean }>("/api/v1/hostel-admin/billing/renew", {
        body: JSON.stringify({ addons: picked, cycle, planId }),
        method: "POST",
      });
      onRaised();

      if (result.reused) {
        toast.success({
          description: "You already have an open plan invoice — pay that one below.",
          title: "Invoice already open",
        });
        onClose();
        return;
      }

      setAway(true);
      await handoff.start({
        endpoint: "/api/v1/hostel-admin/billing/checkout",
        onClose,
        preparing: "Setting up your plan payment",
      });
    } catch (error) {
      failed(error);
    } finally {
      setBusy("");
    }
  }

  const action: PlanBuy = (tier, picked) => {
    const blocked = plan.lifetime
      ? "You're on Lifetime"
      : plan.amountDue > 0
        ? "Invoice open, see above"
        : current && planRank(catalog, tier.id) < planRank(catalog, current)
          ? "Below your plan"
          : "";

    return {
      disabled: Boolean(blocked) || Boolean(busy) || handoff.busy,
      label:
        blocked ||
        (busy === tier.id ? "Opening checkout…" : tier.id === current ? `Extend ${tier.name}` : `Buy ${tier.name}`),
      onClick: () => void buy(tier.id, picked),
    };
  };

  return (
    <>
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open={!away}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Plans</DialogTitle>
          <DialogDescription>
            Paid on Softmato&apos;s secure checkout. A new plan&apos;s time is added after your current period.
          </DialogDescription>
        </DialogHeader>
        {plan.lifetime ? (
          <p className="rounded-xl border border-brand-teal/30 bg-brand-teal/10 px-4 py-3 text-sm text-foreground">
            Your hostel is on the Lifetime plan. There is nothing to renew or pay, ever.
          </p>
        ) : (
          <>
            {plan.amountDue > 0 ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
                <p className="min-w-0 flex-1 text-foreground">
                  An invoice of {rupees(plan.amountDue)} is open.{" "}
                  {cancellable(plan) ? "Pay it from the bill, or cancel it to choose another plan." : "Pay it from the bill first."}
                </p>
                {cancellable(plan) ? <CancelInvoiceButton onCancelled={onRaised} /> : null}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-center gap-3">
              {lifetimeOpen ? (
                <div className="inline-flex rounded-full border border-border bg-muted/60 p-1">
                  {(
                    [
                      { id: "standard", label: "Standard plans" },
                      { id: "lifetime", label: "Lifetime offer" },
                    ] as const
                  ).map((chip) => (
                    <button
                      aria-pressed={shown === chip.id}
                      className={cn(
                        "rounded-full px-4 py-1.5 text-sm font-semibold transition-colors",
                        shown === chip.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                      )}
                      key={chip.id}
                      onClick={() => setTab(chip.id)}
                      type="button"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {shown === "standard" ? <BillingToggle catalog={catalog} cycle={cycle} onCycleChange={setCycle} /> : null}
            </div>
            {shown === "standard" ? (
              <div className="[&>div]:mt-2">
                <PlanCards addons={addons} buy={action} catalog={catalog} cycle={cycle} />
                {isRunning(plan) && plan.planId ? (
                  <p className="mt-4 text-center text-xs text-muted-foreground">
                    An add-on switched on now also pays for the days left on your current plan.
                  </p>
                ) : null}
              </div>
            ) : (
              // Its buttons go to the lifetime checkout, which skips the sign-in step for a signed-in owner.
              <div className="[&>section]:mt-0">
                <LifetimeDeal availability={availability} catalog={catalog} deal={lifetime} identity={identity} />
              </div>
            )}
            <a
              className="mx-auto text-xs font-semibold text-brand-teal hover:underline"
              href="/plans-pricing"
              rel="noopener"
              target="_blank"
            >
              Full plan details
            </a>
          </>
        )}
      </DialogContent>
    </Dialog>
    {handoff.overlay}
    </>
  );
}

function PlanCard({
  addons,
  onRaised,
  plan,
  sold,
}: {
  addons: string[];
  onRaised: () => void;
  plan: BillingPlan;
  sold: string[];
}) {
  const { plans: catalog } = useSiteConfig();
  const [upgrading, setUpgrading] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const days = plan.daysRemaining;
  const expiring = days !== null && days <= 14;
  const expired = days === 0;
  // Nothing may be owed: with an invoice open, that invoice is what gets paid.
  const clear = plan.amountDue <= 0 && Boolean(plan.planId);
  const canRenew = clear && Boolean(plan.cycle) && days !== null && days <= RENEW_WITHIN_DAYS;
  // On the trial or Free: any plan can be bought, any time.
  const canChoose = plan.amountDue <= 0 && !plan.planId && !plan.lifetime;
  const [now] = useState(() => Date.now());
  const onTrial = Boolean(plan.trialEndsAt) && Date.parse(plan.trialEndsAt ?? "") > now;
  const canUpgrade =
    clear &&
    days !== null &&
    days > 0 &&
    catalog.plans.some((tier) => planRank(catalog, tier.id) > planRank(catalog, plan.planId ?? ""));

  async function renew() {
    setRenewing(true);

    try {
      await raiseRenewal(plan.planId ?? "", plan.cycle ?? "");
      onRaised();
    } catch (error) {
      failed(error);
    } finally {
      setRenewing(false);
    }
  }

  return (
    <section
      className={cn(
        "rounded-2xl border p-5",
        expiring ? "border-warning/40 bg-warning/5" : "border-border bg-surface",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-teal/10 text-brand-teal">
          <PlanMark
            className="size-8"
            free={!plan.planId}
            lifetime={Boolean(plan.lifetime)}
            rank={Math.max(0, planRank(catalog, plan.planId ?? ""))}
          />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Current plan
          </p>
          <p className="mt-1 text-lg font-bold text-foreground">
            {plan.planName ?? (onTrial ? "Free trial" : plan.trialEndsAt ? (catalog.free?.name ?? "Free") : "No plan chosen yet")}
            {plan.cycleLabel ? (
              <span className="font-normal text-muted-foreground">
                {" \u00b7 "}
                {plan.cycleLabel}
              </span>
            ) : null}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge status={plan.status.replaceAll("_", " ")} />
            {plan.price ? (
              <span className="text-xs text-muted-foreground">
                {rupees(plan.price)} {plan.lifetime ? "paid once" : "per cycle"}
              </span>
            ) : null}
          </div>
        </div>

        {plan.lifetime ? (
          <div className="text-right">
            <p className="text-3xl font-bold text-brand-teal">For life</p>
            <p className="text-xs font-semibold text-muted-foreground">nothing to renew</p>
          </div>
        ) : days !== null ? (
          <div className="text-right">
            <p
              className={cn(
                "text-3xl font-bold tabular-nums",
                expiring ? "text-warning" : "text-foreground",
              )}
            >
              {days}
            </p>
            <p className="text-xs font-semibold text-muted-foreground">
              {days === 1 ? "day left" : "days left"}
            </p>
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <CalendarClock className="size-3.5" />
        {plan.lifetime ? (
          <span>Lifetime plan — paid once, every feature of {plan.planName ?? "this plan"}, no renewals.</span>
        ) : expired ? (
          <span className="font-semibold text-warning">
            This plan has reached the end of its paid period.
          </span>
        ) : plan.currentPeriodEnd ? (
          // "Runs", not "paid", while a balance is owed: a team hostel's plan
          // starts the day it is filed, before the money is in.
          <span>
            {plan.amountDue > 0 && !isRunning(plan) ? "Runs until" : "Paid until"}{" "}
            {shortDate(plan.currentPeriodEnd)}
          </span>
        ) : plan.amountPaid > 0 ? (
          // A part payment is money received, and saying "nothing paid" beside
          // it read as the payment having been lost.
          <span>
            Paid {rupees(plan.amountPaid)} of {rupees(plan.amountPaid + plan.amountDue)}
          </span>
        ) : (
          <span>Nothing has been paid for yet.</span>
        )}
        {plan.dueBy && !isRunning(plan) ? (
          <span className="font-semibold text-warning">
            Balance due by {shortDate(plan.dueBy)}
          </span>
        ) : null}

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {isRunning(plan) ? null : <PayPlanButton />}
          {cancellable(plan) ? <CancelInvoiceButton onCancelled={onRaised} /> : null}
          {/* One button to the plans: with nothing bought yet, it is the call to buy. */}
          <button
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition",
              canChoose
                ? "bg-brand-teal text-white hover:brightness-110"
                : "border border-border text-foreground hover:border-brand-teal/40",
            )}
            onClick={() => setPlansOpen(true)}
            type="button"
          >
            {canChoose ? <ArrowUpCircle className="size-3.5" /> : <LayoutList className="size-3.5" />}
            {canChoose ? "Choose a plan" : "See plans"}
          </button>
          {/* The plan starts after the trial (servicePeriod), so nothing is lost by buying early. */}
          {canChoose && onTrial && days ? (
            <p className="basis-full text-right text-xs text-muted-foreground">
              Buy now and keep the {days === 1 ? "1 trial day" : `${days} trial days`} left.
            </p>
          ) : null}
          {canUpgrade ? (
            <button
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-teal/40 px-3 text-xs font-bold text-brand-teal transition hover:bg-brand-teal/10"
              onClick={() => setUpgrading(true)}
              type="button"
            >
              <ArrowUpCircle className="size-3.5" />
              Upgrade plan
            </button>
          ) : null}
          {canRenew ? (
            <button
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-teal px-3 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-60"
              disabled={renewing}
              onClick={() => void renew()}
              type="button"
            >
              {renewing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Pay for this plan
            </button>
          ) : null}
        </div>
      </div>

      {plansOpen ? (
        <PlansDialog addons={addons} onClose={() => setPlansOpen(false)} onRaised={onRaised} plan={plan} sold={sold} />
      ) : null}
      {upgrading ? (
        <UpgradeDialog
          addons={addons}
          current={plan.planId ?? ""}
          cycle={plan.cycle}
          onClose={() => setUpgrading(false)}
          onRaised={onRaised}
        />
      ) : null}
    </section>
  );
}

function Panel({
  children,
  empty,
  icon,
  title,
}: {
  children: React.ReactNode[];
  empty: string;
  icon: React.ReactNode;
  title: string;
}) {
  return (
    <section>
      <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
        {icon}
        {title}
      </h2>

      {children.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul className="mt-3 space-y-2.5">{children}</ul>
      )}
    </section>
  );
}

/** The row's mark: the plan's own drawing on an invoice, a receipt on a payment, told apart at a glance. */
function RowMark({ children, tone }: { children: React.ReactNode; tone: "invoice" | "receipt" }) {
  return (
    <span
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-xl",
        tone === "invoice" ? "bg-brand-teal/10 text-brand-teal" : "bg-success/10 text-success",
      )}
    >
      {children}
    </span>
  );
}

function InvoiceRow({
  invoice,
  payEarly,
  rank,
}: {
  invoice: BillingInvoiceRow;
  /** The plan is running: an open invoice gets a quiet Pay button instead of the banner. */
  payEarly: boolean;
  rank: number;
}) {
  return (
    <li className="flex gap-3.5 rounded-xl border border-border bg-surface p-4">
      <RowMark tone="invoice">
        <PlanMark className="size-6" rank={Math.max(0, rank)} />
      </RowMark>
      <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {invoice.planName}{" "}
            <span className="font-normal text-muted-foreground">
              · {invoice.cycleLabel}
            </span>
          </p>

          {/*
            The number printed on the page leads, because that is what the owner
            is reading off their copy when they ring us. Ours sits beside it in
            the muted ink — it is the one every other screen in this portal
            indexes by, and showing only one guarantees they are holding the
            other.
          */}
          <p className="mt-1 font-mono text-xs text-foreground/70">
            {invoice.printedNumber}
            {invoice.printedNumber === invoice.invoiceNumber ? null : (
              <span className="text-muted-foreground">
                {" · "}
                {invoice.invoiceNumber}
              </span>
            )}
          </p>

          <p className="mt-1 text-xs text-muted-foreground">
            Issued {shortDate(invoice.issuedAt)}
            {invoice.dueAt ? ` · due ${shortDate(invoice.dueAt)}` : ""}
          </p>
        </div>

        <div className="text-right">
          <p className="text-lg font-bold tabular-nums text-foreground">
            {rupees(invoice.amount)}
          </p>
          {invoice.outstanding > 0 ? (
            <p className="text-xs font-semibold text-warning">
              {rupees(invoice.outstanding)} outstanding
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge status={invoice.status} />

        {/*
          A printed number of its own means there is a document, Softmato's or
          ours. A bill raised at checkout or for an add-on gets one when paying
          starts, so until then there is nothing to download.
        */}
        {invoice.printedNumber !== invoice.invoiceNumber ? (
          <button
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-brand-teal/40"
            onClick={() =>
              grabDocument(invoice.documentUrl, invoice.printedNumber, "Invoice")
            }
            type="button"
          >
            <Download className="size-3.5" />
            Invoice PDF
          </button>
        ) : null}

        {payEarly && invoice.outstanding > 0 ? (
          <CheckoutHandoffButton
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-teal px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-60"
            endpoint="/api/v1/hostel-admin/billing/checkout"
            hint={false}
            label={`Pay ${rupees(invoice.outstanding)}`}
            preparing="Setting up your plan payment"
          />
        ) : null}
      </div>
      </div>
    </li>
  );
}

function PaymentRow({ payment }: { payment: BillingPaymentRow }) {
  return (
    <li className="flex gap-3.5 rounded-xl border border-border bg-surface p-4">
      <RowMark tone="receipt">
        <Receipt className="size-5" />
      </RowMark>
      <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            {payment.method === "CASH"
              ? "Cash, collected in person"
              : payment.method === "MANUAL"
                ? "Paid by QR, sent to us for checking"
                : (payment.provider ?? "Online payment")}
          </p>

          <p className="mt-1 font-mono text-xs text-foreground/70">
            {payment.printedNumber ?? payment.receiptNumber ?? "—"}
            {payment.receiptNumber &&
            payment.printedNumber !== payment.receiptNumber ? (
              <span className="text-muted-foreground">
                {" · "}
                {payment.receiptNumber}
              </span>
            ) : null}
          </p>

          <p className="mt-1 text-xs text-muted-foreground">
            {shortDate(payment.paidAt)}
            {payment.providerRef ? ` · ref ${payment.providerRef}` : ""}
          </p>
        </div>

        <p className="text-lg font-bold tabular-nums text-foreground">
          {rupees(payment.amount)}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {/* `IN_REVIEW` is the one status that cannot be printed as its enum. */}
        <Badge
          status={payment.status === "IN_REVIEW" ? "IN REVIEW" : payment.status}
        />

        {payment.documentUrl ? (
          <button
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-brand-teal/40"
            onClick={() =>
              grabDocument(
                payment.documentUrl as string,
                payment.printedNumber ?? payment.receiptNumber ?? "receipt",
                "Receipt",
              )
            }
            type="button"
          >
            <Download className="size-3.5" />
            Receipt PDF
          </button>
        ) : (
          /*
           * A receipt exists only for money that arrived. A pending or failed
           * attempt has none — not because we could not produce one, but
           * because it would assert something untrue.
           */
          <span className="text-xs text-muted-foreground">
            No receipt until this payment settles
          </span>
        )}
      </div>
      </div>
    </li>
  );
}

export function Badge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide",
        STATUS_TONE[status] ?? "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {status.toLowerCase()}
    </span>
  );
}
