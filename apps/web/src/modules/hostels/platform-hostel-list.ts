import type { PipelineStage, Types } from "mongoose";

import { escapeRegex } from "@/lib/validators";
import { HostelModel } from "@hostel/db/models/Hostel";

/**
 * The superadmin hostel list's server-side reading, so Hostel Approvals and
 * Subscriptions page on the server and their tab counts stay right past one page
 * of hostels. Go: `server/internal/modules/hostels/platform_list.go` — keep the
 * two in step.
 *
 * - `stage` is `hostel-approval-rules.ts`: pending = awaiting our decision, owner
 *   = still with the owner (KYC unsent or sent back, an older draft never
 *   submitted or asked for more), approved (published too), rejected. Support
 *   adds live = approved or published and not suspended, and suspended = by
 *   status or by a plan suspension that has started, its grace days included.
 * - `billable` is Subscriptions: approved, published or suspended main hostels.
 * - `plan` is a Subscriptions tab, from the hostel's plan as it stands
 *   (`standingOf` on that page); read only with `billable`.
 *
 * Counts ignore stage, plan, search and city, so the tiles and tabs stay put
 * while the reviewer narrows the table.
 */

const EXPIRING_MS = 14 * 24 * 60 * 60 * 1000;

export type PlatformHostelListFilter = {
  archived: boolean;
  billable: boolean;
  city?: string;
  limit: number;
  now: Date;
  plan?: string;
  search?: string;
  skip: number;
  stage?: string;
  status?: string;
  verificationStatus?: string;
};

type Expr = Record<string, unknown>;

const eq = (a: unknown, b: unknown): Expr => ({ $eq: [a, b] });
const isDate = (path: string): Expr => eq({ $type: path }, "date");
const undecided: Expr = { $in: ["$status", ["DRAFT", "PENDING_APPROVAL"]] };
const when = (cond: unknown, then: unknown) => ({ case: cond, then });

/** isWithOwner / isAwaitingDecision / isApproved over the hostel and its newest application ($_app). */
function stageExpr(): Expr {
  const app = { $ifNull: [{ $first: "$_app.status" }, ""] };
  const withOwner = {
    $cond: [
      eq("$kyc.required", true),
      { $ne: [{ $ifNull: ["$kyc.status", "DRAFT"] }, "SUBMITTED"] },
      {
        $or: [
          eq(app, "NEEDS_MORE_INFO"),
          { $and: [eq("$status", "DRAFT"), { $ne: [app, "PENDING"] }] },
        ],
      },
    ],
  };
  return {
    $switch: {
      branches: [
        when({ $and: [undecided, withOwner] }, "owner"),
        when(undecided, "pending"),
        when({ $in: ["$status", ["APPROVED", "PUBLISHED"]] }, "approved"),
        when(eq("$status", "REJECTED"), "rejected"),
      ],
      default: "other",
    },
  };
}

/** `hostel-suspension.ts` stage(now) is set: started, with a grace end. */
const suspendedExpr = (now: Date): Expr => ({
  $and: [
    isDate("$suspension.startedAt"),
    isDate("$suspension.graceEndsAt"),
    { $lte: ["$suspension.startedAt", now] },
  ],
});

/** live / suspended, read after $_stage. */
const accessExpr = (now: Date): Expr => ({
  $switch: {
    branches: [
      when({ $or: [eq("$status", "SUSPENDED"), suspendedExpr(now)] }, "suspended"),
      when(eq("$_stage", "approved"), "live"),
    ],
    default: "other",
  },
});

/**
 * standingOf folded into the Subscriptions tabs: active (ACTIVE, LIFETIME),
 * attention (DUE, EXPIRED, UNPAID), free (TRIAL, FREE), none (no plan,
 * CANCELLED). $_plan is the hostel's plan row.
 */
function planTabExpr(now: Date): Expr {
  const cpe = "$_plan.currentPeriodEnd";
  const future = (path: string) => ({ $and: [isDate(path), { $gt: [path, now] }] });
  const within = (path: string) => ({ $and: [isDate(path), { $lte: [cpe, path] }] });
  const status = "$_plan.status";
  const active = {
    $switch: {
      branches: [
        when({ $not: [future(cpe)] }, "attention"),
        when(within("$_plan.trialEndsAt"), "free"),
        when(within("$_plan.freeUntil"), "free"),
      ],
      default: "active",
    },
  };
  return {
    $switch: {
      branches: [
        when(eq({ $type: "$_plan" }, "missing"), "none"),
        when(eq("$_plan.lifetime", true), "active"),
        when(eq(status, "CANCELLED"), "none"),
        when(eq(status, "PAST_DUE"), "attention"),
        when(eq(status, "ACTIVE"), active),
        when(eq(status, "EXPIRED"), "attention"),
        when(future("$_plan.freeUntil"), "free"),
        when(future("$_plan.trialEndsAt"), "free"),
      ],
      default: "attention",
    },
  };
}

function pipeline(f: PlatformHostelListFilter): PipelineStage[] {
  const base: Record<string, unknown> = { isDeleted: f.archived };
  if (f.status) base.status = f.status;
  if (f.verificationStatus) base.verificationStatus = f.verificationStatus;
  if (f.billable) {
    base.parentHostelId = null;
    base.$or = [
      { status: { $in: ["APPROVED", "PUBLISHED", "SUSPENDED"] } },
      { "suspension.startedAt": { $lte: f.now }, "suspension.graceEndsAt": { $type: "date" } },
    ];
  }
  // Only what the stage, tabs, search and sort read: $facet holds every matched
  // row in memory, and the page's rows are read whole afterwards.
  const keep = Object.fromEntries(
    [
      "createdAt",
      "status",
      "kyc.required",
      "kyc.status",
      "name",
      "slug",
      "location.area",
      "location.city",
      "suspension.startedAt",
      "suspension.graceEndsAt",
    ].map((key) => [key, 1]),
  );
  const stages: PipelineStage[] = [
    { $match: base },
    { $project: keep },
    {
      $lookup: {
        as: "_app",
        foreignField: "hostelId",
        from: "hostelapplications",
        localField: "_id",
        pipeline: [
          { $match: { isDeleted: false } },
          { $sort: { createdAt: -1 } },
          { $limit: 1 },
          { $project: { _id: 0, status: 1 } },
        ],
      },
    },
    { $addFields: { _stage: stageExpr() } },
    { $addFields: { _access: accessExpr(f.now) } },
  ];
  const narrow: Record<string, unknown> = {};
  if (f.stage) narrow[f.stage === "live" || f.stage === "suspended" ? "_access" : "_stage"] = f.stage;
  if (f.city) narrow["location.city"] = f.city;
  const searchIn = ["name", "slug", "location.area", "location.city"];
  const facets: Record<string, PipelineStage.FacetPipelineStage[]> = {
    access: [{ $group: { _id: "$_access", n: { $sum: 1 } } }],
    cities: [{ $group: { _id: "$location.city" } }],
    stages: [{ $group: { _id: "$_stage", n: { $sum: 1 } } }],
  };
  if (f.billable) {
    const notWithin = (path: string) => ({
      $not: [{ $and: [isDate(path), { $lte: ["$_plan.currentPeriodEnd", path] }] }],
    });
    stages.push(
      {
        $lookup: { as: "_plan", foreignField: "hostelId", from: "hostelsubscriptions", localField: "_id" },
      },
      { $addFields: { _plan: { $first: "$_plan" } } },
      {
        $addFields: {
          // An ACTIVE paid period that runs out within the fortnight.
          _expiring: {
            $and: [
              eq("$_plan.status", "ACTIVE"),
              { $ne: ["$_plan.lifetime", true] },
              isDate("$_plan.currentPeriodEnd"),
              { $gt: ["$_plan.currentPeriodEnd", f.now] },
              { $lt: ["$_plan.currentPeriodEnd", new Date(f.now.getTime() + EXPIRING_MS)] },
              notWithin("$_plan.trialEndsAt"),
              notWithin("$_plan.freeUntil"),
            ],
          },
          _suspended: suspendedExpr(f.now),
          _tab: planTabExpr(f.now),
        },
      },
    );
    searchIn.push("_plan.planName");
    if (f.plan === "suspended") narrow._suspended = true;
    else if (f.plan) narrow._tab = f.plan;
    const count = (cond: Expr) => ({ $sum: { $cond: [cond, 1, 0] } });
    facets.plans = [
      {
        $group: {
          _id: null,
          active: count(eq("$_tab", "active")),
          attention: count(eq("$_tab", "attention")),
          expiring: count(eq("$_expiring", true)),
          free: count(eq("$_tab", "free")),
          none: count(eq("$_tab", "none")),
          suspended: count(eq("$_suspended", true)),
        },
      },
    ];
  }
  if (f.search) {
    const pattern = new RegExp(escapeRegex(f.search), "i");
    narrow.$or = searchIn.map((path) => ({ [path]: pattern }));
  }
  facets.rows = [
    { $match: narrow },
    // _id breaks createdAt ties, so a row never shows on two pages or none.
    { $sort: { createdAt: -1, _id: -1 } },
    { $skip: f.skip },
    { $limit: f.limit },
    { $project: { _id: 1 } },
  ];
  facets.total = [{ $match: narrow }, { $count: "n" }];
  stages.push({ $facet: facets });
  return stages;
}

type Facets = {
  access: Array<{ _id: string; n: number }>;
  cities: Array<{ _id: string | null }>;
  plans?: Array<Record<string, number>>;
  rows: Array<{ _id: Types.ObjectId }>;
  stages: Array<{ _id: string; n: number }>;
  total: Array<{ n: number }>;
};

/** Live (approved or published) branches per main hostel: a branch bills to its main hostel. */
async function liveBranches(mains: Types.ObjectId[]) {
  if (mains.length === 0) return new Map<string, number>();
  const rows = await HostelModel.aggregate<{ _id: Types.ObjectId; n: number }>([
    {
      $match: {
        isDeleted: false,
        parentHostelId: { $in: mains },
        status: { $in: ["APPROVED", "PUBLISHED"] },
      },
    },
    { $group: { _id: "$parentHostelId", n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [row._id.toString(), row.n]));
}

export async function runPlatformHostelList(f: PlatformHostelListFilter) {
  const [out] = await HostelModel.aggregate<Facets>(pipeline(f));
  const stageCount = new Map((out?.stages ?? []).map((row) => [row._id, row.n]));
  const accessCount = new Map((out?.access ?? []).map((row) => [row._id, row.n]));
  const ids = (out?.rows ?? []).map((row) => row._id);
  const all = [...stageCount.values()].reduce((sum, n) => sum + n, 0);
  const plans = out?.plans?.[0];

  return {
    branches: f.billable ? await liveBranches(ids) : null,
    cities: (out?.cities ?? [])
      .flatMap((row) => (row._id ? [row._id] : []))
      .sort(),
    counts: {
      all,
      approved: stageCount.get("approved") ?? 0,
      live: accessCount.get("live") ?? 0,
      owner: stageCount.get("owner") ?? 0,
      pending: stageCount.get("pending") ?? 0,
      rejected: stageCount.get("rejected") ?? 0,
      suspended: accessCount.get("suspended") ?? 0,
    },
    ids,
    plans: f.billable
      ? {
          active: plans?.active ?? 0,
          attention: plans?.attention ?? 0,
          expiring: plans?.expiring ?? 0,
          free: plans?.free ?? 0,
          none: plans?.none ?? 0,
          suspended: plans?.suspended ?? 0,
        }
      : null,
    total: out?.total?.[0]?.n ?? 0,
  };
}
