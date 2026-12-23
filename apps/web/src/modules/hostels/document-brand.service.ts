import type { Types } from "mongoose";

import { loadSharp } from "@/lib/sharp";
import { readStoredObject } from "@/lib/uploads/verify";
import { billingHostelId } from "@/modules/billing/billing-hostel";
import type { DocumentBrand } from "@/modules/billing/documents/document-parts";
import { brandingForHostel, storedBranding } from "@/modules/hostels/hostel-branding.service";
import { FileAssetModel } from "@hostel/db/models/FileAsset";
import { hostelTheme } from "@hostel/shared/brand/themes";

/**
 * The hostel's logo, name and colour for the papers it hands out, or null when
 * Custom Branding is off — then the platform's wordmark stands. Never throws: a
 * receipt is not held back for its letterhead. Go: `hostels/letterhead.go`.
 */
export async function documentBrand(
  hostelId: string | Types.ObjectId | null | undefined,
  hostelName = "",
): Promise<DocumentBrand | null> {
  if (!hostelId) return null;

  try {
    const shown = await brandingForHostel(hostelId);

    if (!shown) return null;

    return {
      accent: hostelTheme(shown.theme).light.accent,
      logo: shown.logoUrl ? await logoPng((await storedBranding(await billingHostelId(hostelId))).logoAssetId) : null,
      name: shown.name ?? hostelName,
    };
  } catch {
    return null;
  }
}

/** The PDF writer draws PNG only, and a logo is as often WebP. */
async function logoPng(assetId: Types.ObjectId | null | undefined) {
  const asset = assetId
    ? await FileAssetModel.findById(assetId).select("bucket key").lean<{ bucket: string; key: string } | null>()
    : null;
  const bytes = asset ? await readStoredObject(asset) : null;

  if (!bytes) return null;

  const sharp = await loadSharp();

  if (!sharp) return bytes;

  return sharp(bytes).rotate().resize(360, 360, { fit: "inside", withoutEnlargement: true }).png().toBuffer().catch(() => null);
}
