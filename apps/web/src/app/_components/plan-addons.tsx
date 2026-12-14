"use client";

import { useState } from "react";

import { formatBsAdDate } from "@hostel/shared/calendar/bs";
import { addonPrice } from "@hostel/shared/plans/addons";
import { planIncludes, type PlansCatalog } from "@hostel/shared/plans/catalog";

import { CheckoutHandoffButton } from "@/app/_components/checkout-handoff";
import { useConfirm } from "@/app/_components/confirm-dialog";
import { Check, Plus } from "@/components/icons";
import { Switch } from "@/components/ui/switch";
import type { PlanAddonRow } from "@/lib/billing/billing.types";
import { browserApi } from "@/lib/browser-api";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

const rupees = (value: number) => `NPR ${value.toLocaleString("en-IN")}`;

function perMonths(months: number) {
  return months === 12 ? "a year" : months === 1 ? "a month" : `for ${months} months`;
}

/**
 * The add-on switches on a plan card and at checkout: what each costs for the
 * months being bought. A plan that already carries the service says so, which
 * also keeps the buttons of a row of cards level.
 */
export function AddonPicker({
  catalog,
  className,
  disabled = false,
  months,
  onChange,
  picked,
  planId,
  showIncluded = false,
}: {
  catalog: Pick<PlansCatalog, "plans" | "services">;
  className?: string;
  disabled?: boolean;
  months: number;
  onChange: (slugs: string[]) => void;
  picked: string[];
  planId: string;
  showIncluded?: boolean;
}) {
  const rows = catalog.services.filter(
    (service) => (service.addonYearly ?? 0) > 0 && (showIncluded || !planIncludes(catalog, planId, service)),
  );

  if (rows.length === 0) return null;

  return (
    <ul aria-label="Add-ons" className={cn("space-y-2", className)}>
      {rows.map((service) => {
        const included = planIncludes(catalog, planId, service);
        const on = picked.includes(service.slug);

        return (
          <li
            className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-muted/30 px-3 py-2"
            key={service.slug}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">{service.name}</span>
              <span className="block text-xs tabular-nums text-muted-foreground">
                {included
                  ? "Included"
                  : `+ ${rupees(addonPrice(service.addonYearly ?? 0, months))} ${perMonths(months)}`}
              </span>
            </span>
            {included ? (
              <Check className="size-4 shrink-0 text-brand-teal" />
            ) : (
              <Switch
                checked={on}
                disabled={disabled}
                label={`Add ${service.name}`}
                onChange={(next) =>
                  onChange(next ? [...picked, service.slug] : picked.filter((slug) => slug !== service.slug))
                }
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function bsDate(iso: string | null) {
  return iso ? formatBsAdDate(new Date(iso)) : "";
}

/** Where the hostel stands with an add-on, and what it costs from here. */
function standing(addon: PlanAddonRow) {
  const yearly = `${rupees(addon.yearly)} a year`;

  switch (addon.state) {
    case "included":
      return "Included in your plan";
    case "active":
      return addon.on
        ? `On with your plan${addon.until ? `, until ${bsDate(addon.until)}` : ""} · ${yearly}`
        : `Ends ${bsDate(addon.until)}`;
    case "due":
      return `${rupees(addon.amount ?? 0)} on your open invoice. Opens when paid.`;
    case "next":
      return `Joins your next plan bill · ${yearly}`;
    default:
      return addon.amount !== null && addon.amount !== addon.yearly
        ? `${rupees(addon.amount)} for the days left on your plan, then ${yearly}`
        : `${yearly} · ${rupees(addon.monthly)} a month`;
  }
}

/** Plan billing → Add-ons: services on top of the hostel's plan, switched on and off. */
export function PlanAddonsPanel({
  addons,
  due,
  onChanged,
}: {
  addons: PlanAddonRow[];
  /** Left on the open invoice while the plan runs, so a new add-on can be paid from its row; 0 hides Pay. */
  due: number;
  onChanged: () => void;
}) {
  const { confirm, confirmDialog } = useConfirm();
  const [busy, setBusy] = useState("");

  if (addons.length === 0) return null;

  async function toggle(addon: PlanAddonRow, on: boolean) {
    // Only a running plan is billed on the spot; otherwise it waits for the plan's bill.
    const now = on ? addon.amount : null;

    if (
      now !== null &&
      !(await confirm({
        actionLabel: `Add for ${rupees(now)}`,
        cancelLabel: "Not now",
        description: "An invoice is raised now. It opens as soon as you pay it.",
        title: `Add ${addon.name}?`,
      }))
    ) {
      return;
    }

    setBusy(addon.slug);

    try {
      await browserApi("/api/v1/hostel-admin/billing/addons", {
        body: JSON.stringify({ on, slug: addon.slug }),
        method: "POST",
      });
      toast.success({
        description: now !== null ? "Pay the invoice to open it." : undefined,
        title: on ? `${addon.name} added` : `${addon.name} switched off`,
      });
      onChanged();
    } catch (error) {
      toast.error({
        description: error instanceof Error ? error.message : "Try again.",
        title: `Could not change ${addon.name}`,
      });
    } finally {
      setBusy("");
    }
  }

  return (
    <section>
      <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
        <Plus className="size-4" />
        Add-ons
      </h2>
      <ul className="mt-3 space-y-2.5">
        {addons.map((addon) => (
          <li
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-surface p-4"
            key={addon.slug}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">{addon.name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{addon.blurb}</p>
              <p
                className={cn(
                  "mt-1 text-xs font-semibold tabular-nums",
                  addon.state === "due" ? "text-warning" : "text-foreground/80",
                )}
              >
                {standing(addon)}
              </p>
            </div>
            {addon.state === "due" && due > 0 ? (
              <CheckoutHandoffButton
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-teal px-3 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-60"
                endpoint="/api/v1/hostel-admin/billing/checkout"
                hint={false}
                label={`Pay ${rupees(due)}`}
                preparing="Setting up your payment"
              />
            ) : null}
            {addon.state === "included" ? (
              <Check className="size-5 shrink-0 text-brand-teal" />
            ) : (
              <Switch
                checked={addon.on}
                disabled={Boolean(busy)}
                label={addon.name}
                onChange={(on) => void toggle(addon, on)}
              />
            )}
          </li>
        ))}
      </ul>
      {confirmDialog}
    </section>
  );
}
