import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import type { Metadata } from "next";

import { NativeIntro } from "@/app/_components/native-intro";
import { PublicNativeBrandingPage } from "@/app/_components/public-native-branding-page";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbJsonLd, faqJsonLd } from "@/lib/json-ld";
import { nativeBrandingFaq, nativeBrandingJsonLd, nativeList } from "@/lib/native-branding-seo";
import { pageMetadata } from "@/lib/seo";
import { loadSiteConfig } from "@/lib/site-config-server";

export const metadata: Metadata = pageMetadata({
  description: `Run your hostel on its own web address and its own app, with your name, logo and colour. Rent the ${PLATFORM_NAME} software on top of any plan in Nepal.`,
  eyebrow: "Native Branding",
  keywords: [
    "white label hostel management software",
    "own hostel app Nepal",
    "hostel mobile app",
    "hostel website and app",
    "hostel app in my own name",
  ],
  path: "/native-branding",
  title: "White Label Hostel Software: Your Own App",
});

export default async function NativeBrandingPage() {
  const price = nativeList((await loadSiteConfig()).plans.native);
  const faq = nativeBrandingFaq(price);

  return (
    <>
      <JsonLd
        data={[
          nativeBrandingJsonLd(price),
          breadcrumbJsonLd([
            { name: "Home", path: "/" },
            { name: "Native Branding", path: "/native-branding" },
          ]),
          faqJsonLd(faq),
        ]}
      />
      <NativeIntro />
      <PublicNativeBrandingPage faq={faq} price={price} />
    </>
  );
}
