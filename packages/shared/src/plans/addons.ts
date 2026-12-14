/**
 * Services sold on top of a plan that does not carry them: Custom Branding on
 * Go and Pro today, any service a superadmin puts a yearly price on tomorrow
 * (`addonYearly`). One price a year whatever the plan's cycle; a bill charges
 * the share of it the bill covers. Imports only the catalogue beside it, and
 * is mirrored by `server/internal/platform/plans/addons.go`.
 */

import { planIncludes, type PlansCatalog, type PlanServiceLike } from "./catalog";

/**
 * A hostel's add-on. `on` is the owner's choice and decides the next bill;
 * `paidAt` is what unlocks it. Once paid it lasts as long as the plan runs, so
 * bonus days and recharges carry it. `until` is set when a plan bill is paid
 * without it (the end of the period it was paid for), or on a lifetime plan,
 * which has no end of its own.
 */
export type HeldAddon = { on: boolean; paidAt?: Date | null; slug: string; until?: Date | null };

/** An add-on as it was billed, kept on the invoice. */
export type BilledAddon = { amount: number; name: string; slug: string };

const DAY_MS = 86_400_000;

/** The add-ons a plan can buy: priced services the plan does not already carry. */
export function addonsFor<Service extends PlanServiceLike>(
  catalog: Pick<PlansCatalog, "plans"> & { services: Service[] },
  planId: string,
): Service[] {
  return catalog.services.filter(
    (service) => (service.addonYearly ?? 0) > 0 && !planIncludes(catalog, planId, service),
  );
}

/** The share of a yearly price for `months`, plus any `days` before them. Never free. */
export function addonPrice(yearly: number, months: number, days = 0) {
  return Math.max(1, Math.round((yearly * months) / 12 + (yearly * days) / 365));
}

/** What the add-ons picked in `slugs` add to `months` of a plan, before any days already running. */
export function addonsExtra(
  catalog: Pick<PlansCatalog, "plans" | "services">,
  planId: string,
  slugs: string[],
  months: number,
) {
  return addonsFor(catalog, planId)
    .filter((service) => slugs.includes(service.slug))
    .reduce((sum, service) => sum + addonPrice(service.addonYearly ?? 0, months), 0);
}

/** Paid, and not past its own end. Whether the plan still runs is `planState`'s question. */
export function addonCovered(held: HeldAddon | undefined, now: Date) {
  return Boolean(held?.paidAt) && (!held?.until || held.until.getTime() > now.getTime());
}

/**
 * The add-on lines of a bill for `months` on `planId`. `runningEnd` is the end
 * of the paid period already running, or null: an add-on switched on part-way
 * pays for those days too, because it opens the moment the bill is paid.
 * `between` is a bill raised between plan bills, which skips what is paid for.
 */
export function addonLines(
  catalog: Pick<PlansCatalog, "plans" | "services">,
  planId: string,
  held: HeldAddon[],
  bill: { between?: boolean; months: number; now: Date; runningEnd: Date | null },
): BilledAddon[] {
  return addonsFor(catalog, planId).flatMap((service) => {
    const row = held.find((addon) => addon.slug === service.slug);

    if (!row?.on) return [];

    const covered = addonCovered(row, bill.now);
    const from = covered ? (row.until ?? bill.runningEnd) : bill.now;
    const unpaid = bill.runningEnd && from ? bill.runningEnd.getTime() - from.getTime() : 0;

    if (bill.between && covered && unpaid <= 0) return [];

    const days = Math.max(0, Math.floor(unpaid / DAY_MS));

    return [
      { amount: addonPrice(service.addonYearly ?? 0, bill.months, days), name: service.name, slug: service.slug },
    ];
  });
}

export function addonsTotal(addons: BilledAddon[] | null | undefined) {
  return (addons ?? []).reduce((sum, addon) => sum + addon.amount, 0);
}

/** "Go + Custom Branding": what a bill, its receipt and its emails call the plan. */
export function nameWithAddons(planName: string, addons: BilledAddon[]) {
  return [planName, ...addons.map((addon) => addon.name)].join(" + ");
}

/** The plan's own name off a bill named by {@link nameWithAddons}. */
export function nameWithoutAddons(billed: string, addons: BilledAddon[] | null | undefined) {
  const suffix = nameWithAddons("", addons ?? []);

  return suffix && billed.endsWith(suffix) ? billed.slice(0, -suffix.length) : billed;
}

/**
 * A bill as its document prints it: a line for the plan, if it buys any, and one
 * for each add-on. Undefined without add-ons, where the document has one line.
 */
export function invoiceLines(
  invoice: { addons?: BilledAddon[] | null; amount: number; planName: string },
  period: string,
) {
  const addons = invoice.addons ?? [];

  if (addons.length === 0) return undefined;

  const plan = invoice.amount - addonsTotal(addons);
  const name = nameWithoutAddons(invoice.planName, addons);

  return [
    ...(plan > 0 ? [{ amount: plan, description: `${name} — ${period}` }] : []),
    ...addons.map((addon) => ({ amount: addon.amount, description: `${addon.name} — plan add-on` })),
  ];
}

/**
 * What a hostel holds once a bill is paid. On a plan bill `periodEnd` is the
 * period that ran before it: an add-on the bill left out ends there. A bill
 * `between` plan bills leaves the others alone.
 */
export function settleAddons(
  held: HeldAddon[],
  billed: BilledAddon[],
  bill: { between?: boolean; now: Date; periodEnd: Date | null; until: Date | null },
): HeldAddon[] {
  return [
    ...held.map((row) => {
      if (billed.some((addon) => addon.slug === row.slug)) {
        return { on: row.on, paidAt: bill.now, slug: row.slug, until: bill.until };
      }

      const ends = !bill.between && row.paidAt ? (bill.periodEnd ?? bill.now) : null;

      return { on: row.on, paidAt: row.paidAt ?? null, slug: row.slug, until: row.until ?? ends };
    }),
    ...billed
      .filter((addon) => !held.some((row) => row.slug === addon.slug))
      .map((addon) => ({ on: true, paidAt: bill.now, slug: addon.slug, until: bill.until })),
  ];
}
