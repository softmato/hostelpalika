import { Types } from "mongoose";
import { z } from "zod";

import type { ApiPrincipal } from "@/lib/api-auth";
import { assertHostelAccess } from "@/lib/tenant";
import { connectToDatabase } from "@/lib/db";
import { getPublicUrl, publicBucket } from "@/lib/r2";
import { billingHostelId } from "@/modules/billing/billing-hostel";
import { addonYearlyFor, BRANDING_SERVICE, hostelServiceUnlocked, planNameFor } from "@/modules/billing/plan-limits";
import { nativeBrandOfHostel, nativeBrandShowsTo } from "@/modules/native-brand/native-brand.service";
import { getSiteConfigSection } from "@/modules/platform-config/site-config.service";
import { AuditLogModel } from "@hostel/db/models/AuditLog";
import { FileAssetModel } from "@hostel/db/models/FileAsset";
import { HostelSettingsModel } from "@hostel/db/models/HostelSettings";
import { DEFAULT_HOSTEL_THEME, HOSTEL_THEME_IDS, hostelTheme } from "@hostel/shared/brand/themes";

/**
 * Custom branding: a hostel's own name and logo in place of the platform's,
 * at the top of the portal, the app and the mail residents get. Receipts stay
 * the platform's certified record. The plans service is the gate, so
 * the superadmin moves it between plans without a deploy. Stored on the main
 * hostel — branches carry their parent's — and kept when the plan lapses.
 * The theme (`@hostel/shared/brand/themes`) swaps the accent colour too.
 */
export const brandingSchema = z.object({
  displayName: z.string().trim().max(40),
  hostelId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  logoAssetId: z.string().regex(/^[a-f\d]{24}$/i).nullable(),
  /** Left out by older clients: the saved theme is kept. */
  theme: z.enum(HOSTEL_THEME_IDS).optional(),
});

/** Kept off `hostel.service` on purpose: that module reaches pdf-lib, and the reader route runs on every portal load. */
class BrandingError extends Error {
  constructor(
    message: string,
    public errorCode: string,
    public status: number,
  ) {
    super(message);
  }
}

/** `resolveAdminHostelId`: the requested hostel if the caller holds it, else their only one. */
function adminHostelId(principal: ApiPrincipal, requested?: string) {
  if (requested) {
    assertHostelAccess(principal, requested);
    return new Types.ObjectId(requested);
  }
  if (principal.hostelIds.length === 1) return new Types.ObjectId(principal.hostelIds[0]);

  throw new BrandingError("A hostelId is required for this hostel admin action.", "HOSTEL_SCOPE_REQUIRED", 422);
}

type BrandingRecord = { displayName?: string; logoAssetId?: Types.ObjectId | null; logoUrl?: string; theme?: string };

async function storedBranding(main: Types.ObjectId) {
  const row = await HostelSettingsModel.findOne({ hostelId: main })
    .select("branding")
    .lean<{ branding?: BrandingRecord } | null>();

  return row?.branding ?? {};
}

function present(branding: BrandingRecord) {
  return {
    displayName: branding.displayName ?? "",
    logoAssetId: branding.logoAssetId?.toString() ?? null,
    logoUrl: branding.logoUrl || null,
    theme: hostelTheme(branding.theme).id,
  };
}

/** The owner's settings view: what is saved, whether it shows, and which plan opens it. */
export async function getBrandingSettings(principal: ApiPrincipal, requestedHostelId?: string) {
  await connectToDatabase();
  const main = await billingHostelId(adminHostelId(principal, requestedHostelId));
  const [branding, unlocked, catalog] = await Promise.all([
    storedBranding(main),
    hostelServiceUnlocked(main, BRANDING_SERVICE),
    getSiteConfigSection("plans"),
  ]);

  return {
    addonYearly: addonYearlyFor(catalog, BRANDING_SERVICE),
    branding: present(branding),
    requiredPlan: planNameFor(catalog, BRANDING_SERVICE),
    unlocked,
  };
}

/**
 * Saves the name and logo. Refused below the plan that includes branding: the
 * UI locks the form, and the server holds the line. The logo must be an image
 * in the public bucket uploaded by this owner or for this hostel; its URL is
 * resolved here, never taken from the request.
 */
export async function saveBranding(principal: ApiPrincipal, input: z.infer<typeof brandingSchema>) {
  await connectToDatabase();
  const hostelId = adminHostelId(principal, input.hostelId);
  const main = await billingHostelId(hostelId);

  if (!(await hostelServiceUnlocked(main, BRANDING_SERVICE))) {
    const catalog = await getSiteConfigSection("plans");
    const plan = planNameFor(catalog, BRANDING_SERVICE) ?? "a higher plan";
    const addon = addonYearlyFor(catalog, BRANDING_SERVICE) ? ", or as an add-on to your plan" : "";
    throw new BrandingError(`Inside Custom Branding comes with ${plan}${addon}.`, "PLAN_FEATURE_LOCKED", 403);
  }

  let logoUrl = "";
  if (input.logoAssetId) {
    const asset = await FileAssetModel.findOne({ _id: input.logoAssetId, isDeleted: { $ne: true } })
      .select("bucket key mimeType ownerId hostelId")
      .lean<{ bucket: string; hostelId?: Types.ObjectId; key: string; mimeType: string; ownerId?: Types.ObjectId } | null>();
    const mine = asset && (asset.ownerId?.toString() === principal.userId || asset.hostelId?.equals(hostelId));

    if (!asset || !mine || asset.bucket !== publicBucket() || !asset.mimeType.startsWith("image/")) {
      throw new BrandingError("Upload the logo as an image first.", "INVALID_LOGO", 422);
    }
    logoUrl = getPublicUrl(asset.key);
  }

  const branding = {
    displayName: input.displayName,
    logoAssetId: input.logoAssetId ? new Types.ObjectId(input.logoAssetId) : null,
    logoUrl,
    theme: input.theme ?? hostelTheme((await storedBranding(main)).theme).id,
  };
  await HostelSettingsModel.updateOne(
    { hostelId: main },
    { $set: { branding, updatedBy: principal.userId }, $setOnInsert: { createdBy: principal.userId } },
    { upsert: true },
  );
  await AuditLogModel.create({
    action: "HOSTEL_BRANDING_UPDATED",
    actorId: principal.userId,
    entityId: main.toString(),
    entityType: "Hostel",
    hostelId: main,
    metadata: { logo: Boolean(logoUrl), name: input.displayName, theme: branding.theme },
  });

  return { branding: present(branding), unlocked: true };
}

/**
 * What a signed-in reader's screens show: the hostel's name and logo, or null
 * for the platform's own. Null too when the plan no longer includes it, or
 * nothing was set. The reader's hostel is their active one (`hostelIds[0]`).
 */
export async function brandingForReader(principal: ApiPrincipal) {
  const hostelId = principal.hostelIds?.[0];
  if (!hostelId || !Types.ObjectId.isValid(hostelId)) return null;

  return brandingForHostel(hostelId, principal.userId);
}

/** A hostel's shown branding (its main hostel's), or null: what its mail and screens carry. Mail ignores the theme. */
export async function brandingForHostel(hostelId: string | Types.ObjectId, readerId?: string) {
  const branding = await shownBranding(hostelId, readerId);
  const theme = hostelTheme(branding?.theme).id;
  if (!branding || (!branding.displayName && !branding.logoUrl && theme === DEFAULT_HOSTEL_THEME)) return null;

  return { logoUrl: branding.logoUrl || null, name: branding.displayName || null, theme };
}

/**
 * What a hostel's screens, mail and papers carry, or null for the platform's own look: its
 * Native Brand while that shows (or to one of its testers in Preview), over its Inside
 * Custom Branding while the plan has it.
 */
export async function shownBranding(hostelId: string | Types.ObjectId, readerId?: string): Promise<BrandingRecord | null> {
  await connectToDatabase();
  const main = await billingHostelId(hostelId);
  const [stored, unlocked, native] = await Promise.all([
    storedBranding(main),
    hostelServiceUnlocked(main, BRANDING_SERVICE),
    nativeBrandOfHostel(main),
  ]);
  if (!nativeBrandShowsTo(native, readerId)) return unlocked ? stored : null;
  const brand = native?.brand;

  return {
    displayName: brand?.name || stored.displayName,
    theme: brand?.color || stored.theme,
    ...(brand?.logoUrl ? { logoAssetId: brand.logoAssetId, logoUrl: brand.logoUrl } : { logoAssetId: stored.logoAssetId, logoUrl: stored.logoUrl }),
  };
}
