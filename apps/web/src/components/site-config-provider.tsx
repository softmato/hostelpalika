"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";

import { browserClientBrand, CLIENT_BOOT, type ClientBrand } from "@/lib/client-brand";
import { DEFAULT_SITE_CONFIG } from "@/lib/platform-config/site-config.defaults";
import type { PublicSiteConfig } from "@/lib/platform-config/platform-config.types";

export type { PublicSiteConfig };

/**
 * Platform-owner-editable website content, fetched once on the server in the
 * public layout and handed to client components below it. Falls back to the
 * shipped defaults so a component rendered outside the provider (or a page that
 * renders before the config resolves) still has something sensible to show.
 */
const FALLBACK: PublicSiteConfig = {
  announcement: DEFAULT_SITE_CONFIG.announcement,
  appNotice: null,
  apps: DEFAULT_SITE_CONFIG.apps,
  content: DEFAULT_SITE_CONFIG.content,
  facilities: DEFAULT_SITE_CONFIG.facilities,
  platformStats: [],
  trialDays: 15, // operationsConfigSchema default
  features: DEFAULT_SITE_CONFIG.features,
  hero: DEFAULT_SITE_CONFIG.hero,
  identity: DEFAULT_SITE_CONFIG.identity,
  legal: DEFAULT_SITE_CONFIG.legal,
  lifetime: DEFAULT_SITE_CONFIG.lifetime,
  leaveHold: null,
  locations: DEFAULT_SITE_CONFIG.locations,
  plans: DEFAULT_SITE_CONFIG.plans,
  questionCall: DEFAULT_SITE_CONFIG.questionCall,
  seo: DEFAULT_SITE_CONFIG.seo,
  social: DEFAULT_SITE_CONFIG.social,
  stats: DEFAULT_SITE_CONFIG.stats,
  trustPoints: DEFAULT_SITE_CONFIG.trustPoints,
};

const SiteConfigContext = createContext<PublicSiteConfig>(FALLBACK);

export function SiteConfigProvider({
  children,
  config,
}: {
  children: ReactNode;
  config: PublicSiteConfig;
}) {
  const client = useClientBrand();
  const value = useMemo(() => (client ? inClientName(config, client) : config), [client, config]);

  // A page the server gave up on is drawn anew by the browser, which does not run the head's script again.
  useLayoutEffect(() => {
    if (!client || document.documentElement.dataset.client !== undefined) return;
    const boot = document.createElement("script");
    boot.textContent = CLIENT_BOOT;
    document.head.append(boot);
  }, [client]);

  return (
    <SiteConfigContext.Provider value={value}>{children}</SiteConfigContext.Provider>
  );
}

const ClientBrandContext = createContext<ClientBrand | null>(null);
const never = () => () => {};

/**
 * The client whose address this page is on, or null on ours (docs/NATIVE_BRANDING.md §6).
 * The server knows it under `app/client`. A portal page is one page for everyone, so there
 * it is known once the page is awake, and `globals.css` hides our mark until then.
 */
export function useClientBrand() {
  const drawn = useContext(ClientBrandContext);
  const found = useSyncExternalStore(never, browserClientBrand, () => null);

  return drawn ?? found;
}

/** The site's settings with the client's name and contacts in place of ours. */
function inClientName(config: PublicSiteConfig, brand: ClientBrand): PublicSiteConfig {
  return {
    ...config,
    announcement: { ...config.announcement, enabled: false },
    appNotice: null,
    identity: {
      ...config.identity,
      siteName: brand.name,
      supportEmail: brand.supportEmail ?? "",
      supportLines: [],
      supportPhone: brand.supportPhone ?? "",
    },
    questionCall: { ...config.questionCall, enabled: false },
  };
}

/** Pages the server draws in the client's name (`app/client/layout.tsx`). */
export function ClientBrandProvider({ brand, children }: { brand: ClientBrand; children: ReactNode }) {
  const config = useContext(SiteConfigContext);
  const value = useMemo(() => inClientName(config, brand), [brand, config]);

  return (
    <ClientBrandContext.Provider value={brand}>
      <SiteConfigContext.Provider value={value}>{children}</SiteConfigContext.Provider>
    </ClientBrandContext.Provider>
  );
}

export function useSiteConfig() {
  return useContext(SiteConfigContext);
}

/**
 * The owner-configured platform name as a drop-in JSX node, for the many spots
 * that only need the word and would otherwise each grow a hook.
 */
export function SiteName() {
  const name = useSiteConfig().identity.siteName;

  return <span data-platform-mark={useClientBrand() ? undefined : ""}>{name}</span>;
}

/** Convenience reader for the most common check — a single feature flag. */
export function useFeatureFlag(flag: keyof PublicSiteConfig["features"]) {
  return useSiteConfig().features[flag];
}
