import { Types } from "mongoose";

import { bsPeriodBounds } from "@/lib/hostel-day";
import { ledgerPipeline } from "@/modules/finance/ledger-read.service";
import { roomLabel } from "@/modules/finance/receipt-pdf";
import { ledgerScopeFrom } from "@/modules/reports/report.service";
import { ComplaintModel } from "@hostel/db/models/Complaint";
import { HostelModel } from "@hostel/db/models/Hostel";
import { InvoiceModel } from "@hostel/db/models/Invoice";
import { MaintenanceRequestModel } from "@hostel/db/models/MaintenanceRequest";
import { MoveOutChecklistModel } from "@hostel/db/models/MoveOutChecklist";
import { PaymentEventModel } from "@hostel/db/models/PaymentEvent";
import { ReceiptModel } from "@hostel/db/models/Receipt";
import { ResidentModel } from "@hostel/db/models/Resident";

/**
 * What only the PDF prints: the people and bills behind the month's figures,
 * so the owner can act on the report without opening the app. Kept out of the
 * screen's payload. Go twin: server/internal/modules/reports/performancedetails.go.
 */
export type PerformanceDetails = {
  complaints: { at: Date | null; category: string; late: boolean; status: string; title: string }[];
  movedIn: { at: Date | null; name: string; room: string }[];
  movedOut: { at: Date | null; name: string; room: string }[];
  /** Everything each resident still owes, across every month, most first. */
  owing: { bills: number; name: string; oldest: string; owed: number; room: string }[];
  /** Every payment settled in the month, whichever month it paid for. */
  received: { amount: number; at: Date; method: string; name: string; receipt: string; room: string }[];
  /** The month's bills added up per resident: who still owes first. */
  rent: { billed: number; method: string; name: string; paid: number; paidOn: Date | null; room: string }[];
  repairs: { at: Date | null; category: string; priority: string; status: string; title: string }[];
  rooms: { beds: number; free: number; hostel: string; occupied: number; rooms: number; type: string }[];
};

type Person = {
  _id: Types.ObjectId;
  firstName?: string;
  fullName?: string | null;
  lastName?: string;
  moveInDate?: Date | null;
  roomNumber?: string | null;
  roomType?: string;
};

const nameOf = (p?: Person) =>
  p?.fullName?.trim() || `${p?.firstName ?? ""} ${p?.lastName ?? ""}`.trim() || "Resident";
// The column is headed Room: "204, Double Sharing", not "Room 204, ...".
const roomOf = (p?: Person) => roomLabel(p?.roomNumber, p?.roomType).replace(/^Room /, "");
const PERSON = "firstName lastName fullName roomNumber roomType moveInDate";

export async function getPerformanceDetails(
  scoped: { hostelId: Types.ObjectId | { $in: Types.ObjectId[] } },
  month: string,
): Promise<PerformanceDetails> {
  const now = new Date();
  const window = bsPeriodBounds(month);
  const end = window.end > now ? now : window.end;
  const inWindow = { $gte: window.start, $lte: end };
  const hostelIds = scoped.hostelId instanceof Types.ObjectId ? [scoped.hostelId] : scoped.hostelId.$in;
  const live = { ...scoped, isDeleted: false };

  const [bills, owing, events, arrived, checklists, done, hostels, complaints, repairs] = await Promise.all([
    InvoiceModel.aggregate<{ method?: string; paidAmount: number; paidDate?: Date; residentId: Types.ObjectId; totalAmount: number }>(
      ledgerPipeline(ledgerScopeFrom(scoped, { period: month })),
    ),
    InvoiceModel.aggregate<{ _id: Types.ObjectId; bills: number; oldest: string | null; owed: number }>([
      ...ledgerPipeline(ledgerScopeFrom(scoped)),
      { $match: { $expr: { $gt: ["$totalAmount", "$paidAmount"] } } },
      { $group: { _id: "$residentId", bills: { $sum: 1 }, oldest: { $min: "$period" }, owed: { $sum: { $subtract: ["$totalAmount", "$paidAmount"] } } } },
      { $sort: { owed: -1 } },
    ]),
    PaymentEventModel.find({ ...scoped, direction: "CREDIT", settledAt: inWindow, status: "SETTLED" })
      .sort({ settledAt: 1 })
      .select("amount provider residentId settledAt")
      .lean<Array<{ _id: Types.ObjectId; amount: number; provider: string; residentId?: Types.ObjectId; settledAt: Date }>>(),
    ResidentModel.find({ ...live, moveInDate: inWindow }).sort({ moveInDate: 1 }).select(PERSON).lean<Person[]>(),
    MoveOutChecklistModel.find({ ...scoped, completedAt: inWindow })
      .sort({ completedAt: 1 })
      .select("residentId completedAt")
      .lean<Array<{ completedAt: Date; residentId: Types.ObjectId }>>(),
    MoveOutChecklistModel.distinct("residentId", { ...scoped, completedAt: { $ne: null } }) as Promise<Types.ObjectId[]>,
    HostelModel.find({ _id: { $in: hostelIds }, isDeleted: false })
      .select("name roomConfigurations")
      .lean<Array<{ name?: string; roomConfigurations?: Array<{ bedsPerRoom?: number; roomType?: string; rooms?: number; vacantBeds?: number }> }>>(),
    ComplaintModel.find({ ...scoped, status: { $in: ["PENDING", "IN_PROGRESS"] } })
      .sort({ slaDueAt: 1 })
      .select("title category status createdAt slaDueAt")
      .lean<Array<{ category?: string; createdAt?: Date; slaDueAt?: Date; status: string; title?: string }>>(),
    MaintenanceRequestModel.find({ ...live, status: { $nin: ["COMPLETED", "CANCELLED"] } })
      .sort({ createdAt: 1 })
      .select("title category status priority createdAt")
      .lean<Array<{ category?: string; createdAt?: Date; priority?: string; status: string; title?: string }>>(),
  ]);
  const leftByStatus = await ResidentModel.find({ ...live, _id: { $nin: done }, status: "MOVED_OUT", updatedAt: inWindow })
    .sort({ updatedAt: 1 })
    .select(PERSON)
    .lean<Person[]>();

  // Everyone the lists name, read once.
  const ids = new Set<string>();
  bills.forEach((b) => ids.add(String(b.residentId)));
  owing.forEach((o) => ids.add(String(o._id)));
  events.forEach((e) => e.residentId && ids.add(String(e.residentId)));
  checklists.forEach((c) => ids.add(String(c.residentId)));
  const people = new Map<string, Person>();
  if (ids.size > 0) {
    const found = await ResidentModel.find({ _id: { $in: [...ids].map((id) => new Types.ObjectId(id)) } })
      .select(PERSON)
      .lean<Person[]>();
    found.forEach((p) => people.set(String(p._id), p));
  }

  const rentBy = new Map<string, PerformanceDetails["rent"][number]>();
  for (const b of bills) {
    const key = String(b.residentId);
    let row = rentBy.get(key);
    if (!row) {
      const p = people.get(key);
      row = { billed: 0, method: "", name: nameOf(p), paid: 0, paidOn: null, room: roomOf(p) };
      rentBy.set(key, row);
    }
    row.billed += b.totalAmount;
    row.paid += b.paidAmount;
    if (b.paidDate && (!row.paidOn || b.paidDate > row.paidOn)) {
      row.paidOn = b.paidDate;
      if (b.method) row.method = b.method;
    }
  }
  const rent = [...rentBy.values()].sort((a, b) => b.billed - b.paid - (a.billed - a.paid) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const numbers = new Map<string, string>();
  if (events.length > 0) {
    const receipts = await ReceiptModel.find({ eventId: { $in: events.map((e) => e._id) }, voidedAt: null })
      .select("eventId receiptNumber")
      .lean<Array<{ eventId: Types.ObjectId; receiptNumber: string }>>();
    receipts.forEach((r) => numbers.set(String(r.eventId), r.receiptNumber));
  }
  const received = events.map((e) => {
    const p = e.residentId ? people.get(String(e.residentId)) : undefined;
    return {
      amount: e.amount,
      at: e.settledAt,
      method: e.provider,
      name: e.residentId ? nameOf(p) : "-",
      receipt: numbers.get(String(e._id)) ?? "",
      room: e.residentId ? roomOf(p) : "",
    };
  });

  return {
    complaints: complaints.map((c) => ({
      at: c.createdAt ?? null,
      category: c.category ?? "",
      late: Boolean(c.slaDueAt && c.slaDueAt < now),
      status: c.status,
      title: c.title ?? "",
    })),
    movedIn: arrived.map((p) => ({ at: p.moveInDate ?? null, name: nameOf(p), room: roomOf(p) })),
    movedOut: [
      ...checklists.map((c) => {
        const p = people.get(String(c.residentId));
        return { at: c.completedAt, name: nameOf(p), room: roomOf(p) };
      }),
      ...leftByStatus.map((p) => ({ at: null, name: nameOf(p), room: roomOf(p) })),
    ],
    owing: owing.map((o) => {
      const p = people.get(String(o._id));
      return { bills: o.bills, name: nameOf(p), oldest: o.oldest ?? "", owed: o.owed, room: roomOf(p) };
    }),
    received,
    rent,
    repairs: repairs.map((r) => ({
      at: r.createdAt ?? null,
      category: r.category ?? "",
      priority: r.priority ?? "",
      status: r.status,
      title: r.title ?? "",
    })),
    rooms: hostels.flatMap((h) =>
      (h.roomConfigurations ?? []).map((r) => {
        const beds = (r.bedsPerRoom ?? 0) * (r.rooms ?? 0);
        return {
          beds,
          free: r.vacantBeds ?? 0,
          hostel: hostels.length > 1 ? (h.name ?? "") : "",
          occupied: Math.max(beds - (r.vacantBeds ?? 0), 0),
          rooms: r.rooms ?? 0,
          type: r.roomType || "Unknown",
        };
      }),
    ),
  };
}
