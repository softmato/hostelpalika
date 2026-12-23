
import { useResource } from "@/hooks/use-resource";
import { CLIENT } from "@/lib/client-brand";
import { publicQuery } from "@/lib/public-queries";
import {
  FALLBACK_SITE_CONFIG,
  type MobileSiteConfig,
} from "@/lib/site-config-api";

const inName = new WeakMap<MobileSiteConfig, MobileSiteConfig>();

/** In a client's app, their name and contacts in place of ours. The same object back each time. */
function inClientName(config: MobileSiteConfig): MobileSiteConfig {
  if (!CLIENT) return config;

  let theirs = inName.get(config);
  if (!theirs) {
    theirs = {
      ...config,
      appNotice: null,
      identity: { address: "", siteName: CLIENT.name, supportEmail: CLIENT.supportEmail ?? "", supportPhone: CLIENT.supportPhone ?? "", tagline: "" },
      questionCall: { ...config.questionCall, enabled: false },
    };
    inName.set(config, theirs);
  }

  return theirs;
}

/**
 * The owner's website configuration, with the shipped defaults standing in
 * until it arrives.
 *
 * The web reads this from a React context filled on the server, so its pages
 * never render a half-configured header. The phone has no server render, so the
 * equivalent is a fallback rather than a loading state: every screen that reads
 * this — Profile, About, Contact, Pricing, the legal pages — is a menu or a
 * document, and showing a spinner in place of a menu that is about to say the
 * same thing either way is worse than showing the defaults for one frame.
 *
 * `config` is therefore never null. `loading` and `error` are still returned
 * for the one screen that needs them: Pricing has no sensible default, because
 * plans are entirely owner-authored and inventing tiers would be fiction.
 */
export function useSiteConfig() {
  const query = publicQuery.siteConfig();
  const resource = useResource<MobileSiteConfig>(query.load, {
    cacheKey: query.key,
    topics: query.topics,
  });

  return {
    config: inClientName(resource.data ?? FALLBACK_SITE_CONFIG),
    /** HostelPalika itself, whoever's app this is: its legal documents are its own. */
    platform: (resource.data ?? FALLBACK_SITE_CONFIG).identity,
    error: resource.error,
    loading: resource.loading,
    refresh: resource.refresh,
    refreshing: resource.refreshing,
    reload: resource.reload,
  };
}
