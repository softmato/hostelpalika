import { useResource } from "@/hooks/use-resource";
import { api } from "@/lib/api";
import { type ApiEnvelope, unwrap } from "@/lib/api-contract";
import { invalidateQuery } from "@/lib/query-cache";

/**
 * Custom branding: the hostel's own name and logo in place of the platform's
 * inside the app, and its accent theme (`@hostel/brand/themes`). The home-screen
 * icon and the splash never change.
 * Gated by the plan (`public-page-branding`); the server refuses a locked save.
 */
export type Branding = { displayName: string; logoAssetId: string | null; logoUrl: string | null; theme: string };
export type BrandingSettings = { branding: Branding; requiredPlan: string | null; unlocked: boolean };
/** `theme` is missing from an older server: read it as the platform green. */
export type ShownBranding = { logoUrl: string | null; name: string | null; theme?: string } | null;

const SHOWN_KEY = "account-branding";

/** `GET /hostel-admin/branding`: owner only. */
export async function getBrandingSettings() {
  return unwrap(await api.get<ApiEnvelope<BrandingSettings>>("/hostel-admin/branding"));
}

/** `PUT /hostel-admin/branding`. 403 PLAN_FEATURE_LOCKED below the plan that includes it. */
export async function saveBranding(input: { displayName: string; logoAssetId: string | null; theme: string }) {
  const saved = unwrap(await api.put<ApiEnvelope<Pick<BrandingSettings, "branding" | "unlocked">>>("/hostel-admin/branding", input));
  invalidateQuery(SHOWN_KEY);

  return saved;
}

const loadShownBranding = async () => unwrap(await api.get<ApiEnvelope<{ branding: ShownBranding }>>("/account/branding")).branding;
const loadNoBranding = async (): Promise<ShownBranding> => null;

/** `GET /account/branding`, for any role: what the header shows, or null for the platform's own. */
export function useShownBranding(enabled = true) {
  // One loader identity per `enabled`: a new function each render reads to
  // `useResource` as a new query, and its spinner never settles.
  return useResource<ShownBranding>(enabled ? loadShownBranding : loadNoBranding, { cacheKey: enabled ? SHOWN_KEY : undefined });
}
