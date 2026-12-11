import { Types } from "mongoose";
import { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { connectToDatabase } from "@/lib/db";
import { fetchPublicPage } from "@/lib/safe-fetch";
import { assertHostelAccess } from "@/lib/tenant";
import { PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import { HostelModel } from "@hostel/db/models/Hostel";
import { HostelSettingsModel } from "@hostel/db/models/HostelSettings";

/**
 * A link from the hostel's own website or social page to its HostelPalika
 * page. Optional, and it earns nothing in our ranking (that would be a link
 * scheme in Google's eyes): it helps the hostel's page and the platform rank.
 * A website is fetched and checked for the link; social sites refuse robots,
 * so a link there is taken on the owner's word. Per hostel: each branch has
 * its own page. Go twin: `hostels/backlink.go`.
 */
export const backlinkSchema = z.object({
  hostelId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  url: z.string().trim().max(500),
});

export type BacklinkStatus = "NOT_FOUND" | "SELF_REPORTED" | "UNREACHABLE" | "VERIFIED";

/** Sites that refuse a robot's visit, so the check can only take the owner's word. Kept in step with Go `socialHosts`. */
export const SOCIAL_HOSTS = [
  "facebook.com",
  "fb.com",
  "instagram.com",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "google.com",
  "g.page",
];

class BacklinkError extends Error {
  constructor(
    message: string,
    public errorCode: string,
    public status: number,
  ) {
    super(message);
  }
}

/** `resolveAdminHostelId` without `hostel.service`, which reaches pdf-lib (`lib/output-tracing.ts`). */
function resolveAdminHostelId(principal: ApiPrincipal, requested?: string) {
  if (requested) {
    assertHostelAccess(principal, requested);
    return new Types.ObjectId(requested);
  }
  if (principal.hostelIds.length === 1) return new Types.ObjectId(principal.hostelIds[0]);

  throw new BacklinkError("A hostelId is required for this hostel admin action.", "HOSTEL_SCOPE_REQUIRED", 422);
}

type BacklinkRow = { checkedAt?: Date | null; status?: BacklinkStatus | null; url?: string };

function present(row: BacklinkRow) {
  return { checkedAt: row.checkedAt?.toISOString() ?? null, status: row.status ?? null, url: row.url ?? "" };
}

type ListingRow = { isDeleted?: boolean; slug?: string; status?: string; verificationStatus?: string };

/**
 * Why the public page 404s, or null when it is live. Mirrors the filter in
 * `getPublicHostelBySlug` (PUBLISHED + VERIFIED, not deleted). Go twin: `notLiveReason`.
 */
export function notLiveReason(hostel: ListingRow | null): string | null {
  if (!hostel || hostel.isDeleted) return "Your hostel is archived.";
  switch (hostel.status) {
    case "DRAFT":
      return "Your listing is still a draft. Finish the profile and KYC, then send it for approval.";
    case "PENDING_APPROVAL":
      return "Your listing is waiting for approval.";
    case "APPROVED":
      return "Your listing is approved but not published yet.";
    case "REJECTED":
      return "Your listing was not approved. Fix what was asked and send it again.";
    case "SUSPENDED":
      return "Your listing is suspended.";
  }
  if (hostel.verificationStatus !== "VERIFIED") return "Your KYC is not verified yet.";
  return null;
}

async function pageUrl(hostelId: Types.ObjectId) {
  const hostel = await HostelModel.findById(hostelId)
    .select("slug status verificationStatus isDeleted")
    .lean<ListingRow | null>();

  return { notLive: notLiveReason(hostel), url: `${PLATFORM_SITE_URL}/hostels/${hostel?.slug ?? ""}` };
}

export async function getBacklink(principal: ApiPrincipal, requestedHostelId?: string) {
  await connectToDatabase();
  const hostelId = resolveAdminHostelId(principal, requestedHostelId);
  const [settings, page] = await Promise.all([
    HostelSettingsModel.findOne({ hostelId }).select("backlink").lean<{ backlink?: BacklinkRow } | null>(),
    pageUrl(hostelId),
  ]);

  return { backlink: present(settings?.backlink ?? {}), notLive: page.notLive, pageUrl: page.url };
}

/** What a link on `url` amounts to: a social page is taken on trust; a website must carry a link to the platform. */
export async function checkBacklink(url: string): Promise<BacklinkStatus> {
  const host = new URL(url).hostname.toLowerCase();
  if (SOCIAL_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) return "SELF_REPORTED";

  try {
    const html = await fetchPublicPage(url);

    return html.toLowerCase().includes("hostelpalika.com") ? "VERIFIED" : "NOT_FOUND";
  } catch {
    return "UNREACHABLE";
  }
}

/** Saves the page that links to the hostel and checks it now. An empty url clears it. */
export async function saveBacklink(principal: ApiPrincipal, input: z.infer<typeof backlinkSchema>) {
  await connectToDatabase();
  const hostelId = resolveAdminHostelId(principal, input.hostelId);

  let row: BacklinkRow = { checkedAt: null, status: null, url: "" };
  if (input.url) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(input.url);
    } catch {}
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      throw new BacklinkError("Paste the full link, starting with https://", "INVALID_URL", 422);
    }
    row = { checkedAt: new Date(), status: await checkBacklink(input.url), url: input.url };
  }

  await HostelSettingsModel.updateOne(
    { hostelId },
    { $set: { backlink: row, updatedBy: principal.userId }, $setOnInsert: { createdBy: principal.userId } },
    { upsert: true },
  );

  const page = await pageUrl(hostelId);

  return { backlink: present(row), notLive: page.notLive, pageUrl: page.url };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Links checked per run: 30 × the 8 s fetch cap fits the job's deadline. Daily runs re-check each link about weekly. */
const RECHECK_BATCH = 30;

/**
 * The backlink-recheck job: links last checked over a week ago are fetched
 * again, oldest first. A link that is gone shows as not done again, so the
 * dashboard card comes back. Social pages are never fetched, so they are skipped.
 * Go twin: `hostels.RecheckBacklinks`.
 */
export async function recheckBacklinks(now = new Date()) {
  await connectToDatabase();
  const rows = await HostelSettingsModel.find({
    "backlink.checkedAt": { $lt: new Date(now.getTime() - WEEK_MS) },
    "backlink.status": { $in: ["NOT_FOUND", "UNREACHABLE", "VERIFIED"] },
    "backlink.url": { $nin: ["", null] },
  })
    .select("backlink")
    .sort({ "backlink.checkedAt": 1 })
    .limit(RECHECK_BATCH)
    .lean<Array<{ _id: Types.ObjectId; backlink: { status: BacklinkStatus; url: string } }>>();

  let found = 0;
  let lost = 0;
  for (const row of rows) {
    const status = await checkBacklink(row.backlink.url);
    if (row.backlink.status === "VERIFIED" && status !== "VERIFIED") lost += 1;
    if (row.backlink.status !== "VERIFIED" && status === "VERIFIED") found += 1;
    await HostelSettingsModel.updateOne({ _id: row._id }, { $set: { "backlink.checkedAt": new Date(), "backlink.status": status } });
  }

  return { checked: rows.length, found, lost };
}
