import { Types } from "mongoose";

import { connectToDatabase } from "@/lib/db";
import { bsPeriodsBetween, hostelPeriodOf, isBsPeriod } from "@/lib/hostel-day";
import { listRecentInvoices } from "@/modules/finance/ledger-read.service";
import { oneOffIn, unfinished, worstStatus } from "@/modules/finance/one-off";
import { countableResidentIds } from "@/modules/finance/resident-scope";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelVerificationModel } from "@hostel/db/models/HostelVerification";
import { PaymentEventModel } from "@hostel/db/models/PaymentEvent";

/**
 * Everything the payments screen needs that is *not* about one month.
 *
 * The screen used to know only the month it was showing, which made three things
 * impossible: totals that mean "this hostel" rather than "this filter", a month
 * picker that can say which months still need attention, and a floor stopping
 * the picker walking back into 1970.
 *
 * **One call, because they are one question.** Fetching a per-month roll-up, a
 * lifetime total and an earliest date separately would be three round trips over
 * the same rows, and they would disagree the moment a payment settled between
 * two of them.
 *
 * Read-only, like every other read on this screen: it never creates an invoice.
 */

/** Invoices are read in one page; a hostel bills ~40 residents a month. */
const MAX_INVOICES = 5000;

export type PeriodRow = {
  collected: number;
  due: number;
  /**
   * Residents who still want a human: unpaid, overdue, or carrying a claim
   * nobody has reviewed. This is the number in the month picker's badge — the
   * whole reason to open a past month is that something in it is unfinished.
   */
  needsAttention: number;
  paid: number;
  period: string;
  total: number;
};

export type PeriodSummary = {
  /**
   * The first month the picker may reach — the month the hostel was approved.
   * Nothing financial can predate the hostel being allowed to take money.
   */
  earliestPeriod: string;
  months: PeriodRow[];
  /** Lifetime figures for this hostel, not for the selected month. */
  overall: {
    collected: number;
    due: number;
    outstanding: number;
    overdueResidents: number;
    paid: number;
    partial: number;
    pendingProofs: number;
    unpaid: number;
  };
};

/**
 * The **Bikram Sambat** month an instant belongs to — the same key an invoice
 * carries.
 *
 * This built `2026-09` off the UTC fields until the cutover, and the mismatch
 * did not fail anywhere: the picker seeded its rows with Gregorian keys, the
 * invoices arrived keyed `2083-05`, and every real month landed in the map
 * through the fallback branch instead of the seeded one. The visible result was
 * a dropdown of a hundred months the hostel had never billed in, with the four
 * real ones sorted above them because `2083` beats `2026` as a string.
 */
function periodOf(date: Date) {
  return hostelPeriodOf(date);
}

/**
 * When this hostel was approved to operate.
 *
 * There is no `approvedAt` on the hostel itself — approval writes
 * `HostelVerification.verifiedAt` — so that is the source, with `createdAt` as
 * the fallback for hostels approved before verification records existed.
 * `createdAt` is a safe floor either way: a hostel cannot have billed anyone
 * before it existed.
 */
async function approvalPeriod(hostelId: Types.ObjectId | string): Promise<string> {
  const [verification, hostel] = await Promise.all([
    HostelVerificationModel.findOne({ hostelId })
      .select("verifiedAt")
      .lean<{ verifiedAt?: Date } | null>(),
    HostelModel.findOne({ _id: hostelId })
      .select("createdAt")
      .lean<{ createdAt?: Date } | null>(),
  ]);

  const approved = verification?.verifiedAt ?? hostel?.createdAt;

  return approved ? periodOf(approved) : periodOf(new Date());
}

/**
 * Every month from `start` to `end` inclusive, newest first.
 *
 * Capped, for the reason the shared walker documents: a hostel record with a bad
 * `createdAt` would otherwise build a dropdown with six hundred entries in it.
 * The cap now drops the *oldest* months rather than stopping at the hundred-and-
 * twentieth from the far end, so a hostel with one bad date still gets a picker
 * open on the months it is actually billing.
 *
 * Stepping a BS month is the whole point — see `bsPeriodsBetween`. The loop that
 * used to live here stepped a Gregorian one.
 */
function monthsBetween(start: string, end: string): string[] {
  return bsPeriodsBetween(start, end).reverse();
}

export async function getPeriodSummary(
  hostelId: Types.ObjectId | string,
): Promise<PeriodSummary> {
  await connectToDatabase();

  // Scoped to countable residents, not to the hostel alone. Without this the
  // badge counted a soft-deleted resident's open invoice while the table below
  // it — which filters properly — showed one row: the same August reading "1
  // resident" and "2 needing attention" on the same screen.
  const residentIds = await countableResidentIds(hostelId);

  const [earliestApproved, invoices, pendingProofs] = await Promise.all([
    approvalPeriod(hostelId),
    listRecentInvoices({ hostelId, residentIds }, MAX_INVOICES),
    PaymentEventModel.countDocuments({
      hostelId,
      residentId: { $in: residentIds },
      source: "RESIDENT_CLAIM",
      status: "PENDING",
    }),
  ]);

  // **A month with invoices is always reachable**, at both ends. A hostel whose
  // verification was recorded late would otherwise have real unpaid invoices
  // sitting behind a floor the picker will not cross; and rent billed ahead of
  // time — a hostel that issues September's invoices in August, which is
  // ordinary — would sit past a ceiling pinned to today. Either way the money
  // exists and the owner has no way to reach it.
  const periodsBilled = invoices
    // `Invoice.period` is nullable by design — an admission fee or any other
    // one-off is not rent *for a month*, so it carries no period at all. Left in,
    // `null` sorts to the front of a `localeCompare` descending sort (it is
    // coerced to the string `"null"`, which every `YYYY-MM` sorts before), so
    // `months[0]` stopped being the newest month and became a phantom row with
    // no period and nothing collected. Every caller that reads "this month" off
    // `months[0]` — the mobile hero above all — then read that hostel's month as
    // zero the moment its first resident was taken in.
    .map((invoice) => invoice.period)
    // Bikram Sambat only, and not because a legacy row is unwelcome. The two
    // ends of this list become a *range* that gets walked a BS month at a time,
    // and `2026-09` compared against `2083-04` as a string is not a comparison
    // of two months — it is two calendars sorted by magnitude. A pre-cutover key
    // still gets its own row further down, through the same fallback that
    // catches any month the range does not cover; what it may not do is decide
    // where the range starts. See `isBsPeriod`.
    .filter((period): period is string => isBsPeriod(period))
    .sort();
  const earliestBilled = periodsBilled.at(0) ?? null;
  const latestBilled = periodsBilled.at(-1) ?? null;
  const current = periodOf(new Date());

  const earliestPeriod =
    earliestBilled && earliestBilled < earliestApproved
      ? earliestBilled
      : earliestApproved;
  const latestPeriod = latestBilled && latestBilled > current ? latestBilled : current;

  const byPeriod = new Map<string, PeriodRow>();

  for (const period of monthsBetween(earliestPeriod, latestPeriod)) {
    byPeriod.set(period, {
      collected: 0,
      due: 0,
      needsAttention: 0,
      paid: 0,
      period,
      total: 0,
    });
  }

  const overdueResidents = new Set<string>();
  const overall = {
    collected: 0,
    due: 0,
    outstanding: 0,
    overdueResidents: 0,
    paid: 0,
    partial: 0,
    pendingProofs,
    unpaid: 0,
  };

  // Counted as residents, like the list: rent and a joining bill are one person.
  const standing = new Map<string, Map<string, string>>();
  const addTo = (
    period: string,
    invoice: { residentId: string; status: string },
    adds: { due: number; paid: number },
  ) => {
    const row = byPeriod.get(period) ?? { collected: 0, due: 0, needsAttention: 0, paid: 0, period, total: 0 };
    const people = standing.get(period) ?? new Map<string, string>();

    row.collected += adds.paid;
    row.due += adds.due;
    people.set(
      invoice.residentId,
      worstStatus(people.get(invoice.residentId) ?? invoice.status, invoice.status),
    );
    byPeriod.set(period, row);
    standing.set(period, people);
  };

  for (const invoice of invoices) {
    /*
     * A bill with no month — joining charges, old dues — counts in the month it
     * was raised and, until it is paid, in the current one: the same rule as the
     * list under the strip (`one-off.ts`), so the two never disagree.
     */
    if (typeof invoice.period === "string" && invoice.period !== "") {
      addTo(invoice.period, invoice, { due: invoice.dueAmount, paid: invoice.paidAmount });
    } else {
      for (const month of [...byPeriod.keys()]) {
        const adds = oneOffIn(invoice, month, current);

        if (adds) addTo(month, invoice, adds);
      }
    }

    overall.collected += invoice.paidAmount;
    overall.due += invoice.dueAmount;
    overall.outstanding += Math.max(invoice.dueAmount - invoice.paidAmount, 0);
    overall.paid += invoice.status === "PAID" ? 1 : 0;
    overall.partial += invoice.status === "PARTIAL" ? 1 : 0;
    overall.unpaid +=
      invoice.status === "UNPAID" || invoice.status === "PENDING_PROOF" ? 1 : 0;

    if (invoice.status === "OVERDUE") {
      // Counted as *residents*, not invoices: three unpaid months is one person
      // to call, and the card says "Overdue Residents".
      overdueResidents.add(invoice.residentId);
    }
  }

  overall.overdueResidents = overdueResidents.size;

  for (const [period, people] of standing) {
    const row = byPeriod.get(period)!;

    for (const status of people.values()) {
      row.total += 1;
      row.paid += status === "PAID" ? 1 : 0;
      row.needsAttention += unfinished(status) ? 1 : 0;
    }
  }

  return {
    earliestPeriod,
    months: [...byPeriod.values()].sort((left, right) =>
      right.period.localeCompare(left.period),
    ),
    overall,
  };
}
