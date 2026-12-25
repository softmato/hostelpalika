import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { DEFAULT_NATIVE_PRICE } from "@hostel/shared/plans/native-brand";
import type { Metadata } from "next";

import { NativeIntro } from "@/app/_components/native-intro";
import { PublicNativeBrandingPage } from "@/app/_components/public-native-branding-page";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbJsonLd } from "@/lib/json-ld";
import { pageMetadata } from "@/lib/seo";
import { loadSiteConfig } from "@/lib/site-config-server";

export const metadata: Metadata = pageMetadata({
  description: `Your hostel's own app in Nepal: ${PLATFORM_NAME}'s hostel management software under your name, logo, web address and mail.`,
  eyebrow: "Native Branding",
  path: "/native-branding",
  title: "Your Hostel's Own App in Nepal",
});

export default async function NativeBrandingPage() {
  const { plans } = await loadSiteConfig();

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "/" },
          { name: "Native Branding", path: "/native-branding" },
        ])}
      />
      <NativeIntro />
      <PublicNativeBrandingPage price={{ ...DEFAULT_NATIVE_PRICE, ...plans.native }} />
    </>
  );
}
