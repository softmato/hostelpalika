import "server-only";

import { connectToDatabase } from "@/lib/db";
import type { PlanAddonRow } from "@/lib/billing/billing.types";
import { billingHostelId } from "@/modules/billing/billing-hostel";
import { BRANDING_SERVICE } from "@/modules/billing/plan-limits";
import { servicePeriod } from "@/modules/billing/softmato/invoice";
import {
  allocateNumber,
  findOpenInvoice,
  getOrCreateSubscription,
  invoiceMonthsLocked,
  paidUntil,
  planBill,
  resolveBillingContact,
  SubscriptionError,
  voidInvoice,
  type SubscriptionRecord,
} from "@/modules/billing/subscription.service";
import { nativeBrandOfHostel, nativeBrandShowsTo } from "@/modules/native-brand/native-brand.service";
import { getSiteConfigSection } from "@/modules/platform-config/site-config.service";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelSubscriptionModel } from "@hostel/db/models/HostelSubscription";
import { SubscriptionInvoiceModel } from "@hostel/db/models/SubscriptionInvoice";
import {
  addonCovered,
  addonLines,
  addonPrice,
  addonsTotal,
  nameWithAddons,
  nameWithoutAddons,
  type HeldAddon,
} from "@hostel/shared/plans/addons";
import { planIncludes } from "@hostel/shared/plans/catalog";

/**
 * Add-ons: services a hostel switches on on top of its plan. The rules are in
 * `packages/shared/src/plans/addons.ts`; this is where a switch meets the bills.
 */

/** The bill for add-ons alone: what is left of the running period, or a year on a lifetime plan. */
function addonBill(subscription: SubscriptionRecord, now: Date) {
  const lifetime = Boolean(subscription.lifetimeSince);
  const runningEnd = paidUntil(subscription, now);

  if (!subscription.planId || (!lifetime && !runningEnd)) return null;

  return {
    months: lifetime ? 12 : 0,
    period: runningEnd ? { endsAt: runningEnd, startsAt: now } : servicePeriod(12, null, now),
    planId: subscription.planId,
    runningEnd,
  };
}

/** Native Branding, while it shows, includes Inside Custom Branding: nobody buys that beside it. */
const hasNativeBranding = async (main: Parameters<typeof nativeBrandOfHostel>[0], now = new Date()) =>
  nativeBrandShowsTo(await nativeBrandOfHostel(main), null, now);

/** Every service sold as an add-on, and where this hostel stands with it. */
export async function getPlanAddons(hostelId: string, now = new Date()): Promise<PlanAddonRow[]> {
  await connectToDatabase();

  const catalog = await getSiteConfigSection("plans");
  const main = await billingHostelId(hostelId);
  const subscription = await HostelSubscriptionModel.findOne({ hostelId: main }).lean<SubscriptionRecord | null>();
  const native = await hasNativeBranding(main, now);
  const open = subscription ? await findOpenInvoice(subscription._id) : null;
  const planId = open?.planId ?? subscription?.planId ?? catalog.plans[0]?.id ?? "";
  const bill = subscription ? addonBill(subscription, now) : null;

  return catalog.services
    .filter((service) => (service.addonYearly ?? 0) > 0)
    .flatMap((service) => {
      const yearly = service.addonYearly ?? 0;
      const held = subscription?.addons?.find((row) => row.slug === service.slug);
      const billed = open?.addons?.find((row) => row.slug === service.slug);
      const row = {
        amount: null,
        blurb: service.blurb,
        monthly: addonPrice(yearly, 1),
        name: service.name,
        on: true,
        slug: service.slug,
        until: null,
        yearly,
      };

      if (planIncludes(catalog, planId, service)) return { ...row, state: "included" as const };

      if (bill && held && addonCovered(held, now)) {
        const until = held.until ?? bill.runningEnd;

        return { ...row, on: held.on, state: "active" as const, until: until?.toISOString() ?? null };
      }

      if (billed) return { ...row, amount: billed.amount, state: "due" as const };
      // Chosen but on no bill: the next plan bill carries it.
      if (held?.on) return { ...row, state: "next" as const };
      // Native Branding includes it.
      if (native && service.slug === BRANDING_SERVICE) return [];

      const [line] = bill
        ? addonLines({ ...catalog, services: [service] }, bill.planId, [{ on: true, slug: service.slug }], {
            between: true,
            months: bill.months,
            now,
            runningEnd: bill.runningEnd,
          })
        : [];

      return { ...row, amount: line?.amount ?? null, on: false, state: "off" as const };
    });
}

/**
 * Switches add-ons to exactly `wanted`, and brings the open bill in line.
 *
 * - A plan bill nobody has paid on is re-priced with them; its plan part is
 *   never touched.
 * - On a running plan with no plan bill open (`between`, the Plan billing
 *   switch), the add-ons not paid for get a bill of their own.
 * - Otherwise the choice waits for the next plan bill.
 *
 * Switching off one that is paid for keeps it until the plan ends.
 */
export async function setPlanAddons(
  hostelId: string,
  wanted: string[],
  actorId: string,
  options: { between?: boolean } = {},
) {
  await connectToDatabase();

  const subscription = await getOrCreateSubscription(hostelId);
  const catalog = await getSiteConfigSection("plans");
  const held = subscription.addons ?? [];

  if (
    wanted.includes(BRANDING_SERVICE) &&
    !held.some((row) => row.on && row.slug === BRANDING_SERVICE) &&
    (await hasNativeBranding(subscription.hostelId))
  ) {
    wanted = wanted.filter((slug) => slug !== BRANDING_SERVICE);
  }

  const sold = catalog.services.filter((service) => (service.addonYearly ?? 0) > 0);
  const addons: HeldAddon[] = [
    ...held.map((row) => ({ ...row, on: wanted.includes(row.slug) })),
    ...sold
      .filter((service) => wanted.includes(service.slug) && !held.some((row) => row.slug === service.slug))
      .map((service) => ({ on: true, paidAt: null, slug: service.slug, until: null })),
  ];

  if (addons.every((row) => row.on === Boolean(held.find((was) => was.slug === row.slug)?.on))) return;

  const open = await findOpenInvoice(subscription._id);

  if (open && (await invoiceMonthsLocked(open))) {
    // The checkout goes on to pay that bill as it stands.
    if (!options.between) return;

    throw new SubscriptionError(
      `Pay invoice ${open.invoiceNumber} first. Then you can change your add-ons.`,
      "INVOICE_LOCKED",
      409,
    );
  }

  await HostelSubscriptionModel.updateOne({ _id: subscription._id }, { $set: { addons } });

  const changed = { ...subscription, addons };

  await AuditLogModel.create({
    action: "SUBSCRIPTION_ADDONS_CHANGED",
    actorId,
    actorType: "USER",
    entityId: subscription._id.toString(),
    entityType: "HostelSubscription",
    hostelId: subscription.hostelId,
    metadata: { addons: addons.filter((row) => row.on).map((row) => row.slug) },
  });

  if (open && open.kind !== "ADDON") {
    const bill = await planBill(
      changed,
      {
        cycleMonths: open.cycleMonths,
        cycleTotal: open.coupon?.listAmount ?? open.amount - addonsTotal(open.addons),
        lifetime: open.lifetime,
        planId: open.planId,
        planName: nameWithoutAddons(open.planName, open.addons),
      },
      open.coupon ?? null,
    );

    await SubscriptionInvoiceModel.updateOne({ _id: open._id, status: "OPEN" }, { $set: bill });

    return;
  }

  if (!options.between) return;
  if (open) await voidInvoice(open, actorId);

  await raiseAddonInvoice(changed, actorId);
}

async function raiseAddonInvoice(subscription: SubscriptionRecord, actorId: string) {
  const now = new Date();
  const bill = addonBill(subscription, now);

  if (!bill) return;

  const addons = addonLines(await getSiteConfigSection("plans"), bill.planId, subscription.addons ?? [], {
    between: true,
    months: bill.months,
    now,
    runningEnd: bill.runningEnd,
  });

  if (addons.length === 0) return;

  const hostel = await HostelModel.findById(subscription.hostelId)
    .select("name")
    .lean<{ name?: string } | null>();
  const owner = await resolveBillingContact(subscription.hostelId);
  const invoiceNumber = await allocateNumber(subscription.hostelId, "SUBSCRIPTION_INVOICE");
  const [first, ...rest] = addons;

  // No document yet: Pay raises it, so switching back off leaves no paper behind.
  const created = await SubscriptionInvoiceModel.create({
    addons,
    agentId: subscription.agentId ?? null,
    amount: addonsTotal(addons),
    billedTo: { email: owner.email, hostelName: hostel?.name, name: owner.name },
    // Required by the schema; an add-on bill buys the days in its period, not a cycle.
    cycle: bill.months ? "annual" : "monthly",
    cycleMonths: bill.months || 1,
    dueAt: null,
    hostelId: subscription.hostelId,
    invoiceNumber,
    issuedAt: now,
    kind: "ADDON",
    periodEnd: bill.period.endsAt,
    periodStart: bill.period.startsAt,
    planId: bill.planId,
    planName: nameWithAddons(first.name, rest),
    source: "PUBLIC",
    status: "OPEN",
    subscriptionId: subscription._id,
  });

  await AuditLogModel.create({
    action: "SUBSCRIPTION_ADDON_INVOICE_ISSUED",
    actorId,
    actorType: "USER",
    entityId: created._id.toString(),
    entityType: "SubscriptionInvoice",
    hostelId: subscription.hostelId,
    metadata: { addons: addons.map((addon) => addon.slug), amount: addonsTotal(addons), invoiceNumber },
  });
}
