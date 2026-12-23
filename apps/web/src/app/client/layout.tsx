import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { ClientBrandProvider } from "@/components/site-config-provider";
import { UNNAMED_BRAND } from "@/lib/client-brand";
import { requestBrand } from "@/lib/client-brand-server";
import { NOINDEX } from "@/lib/seo";

/**
 * The screens a client's people open signed out, on the client's own address: `proxy.ts`
 * leads `/login` here and the address bar still says `/login` (docs/NATIVE_BRANDING.md §6).
 * Each page under this folder is the site's own, drawn in the client's name by the server,
 * so ours stay ready-made for everyone and never wait for a brand.
 */
export async function generateMetadata(): Promise<Metadata> {
  const brand = (await requestBrand())?.brand ?? UNNAMED_BRAND;
  const images = brand.logoUrl ? [brand.logoUrl] : [];

  return {
    appleWebApp: { capable: true, statusBarStyle: "default", title: brand.shortName },
    applicationName: brand.name,
    authors: null,
    creator: null,
    description: brand.name,
    keywords: null,
    openGraph: { images, siteName: brand.name, title: brand.name, type: "website" },
    publisher: null,
    robots: NOINDEX,
    title: { default: brand.name, template: `%s · ${brand.name}` },
    twitter: { card: "summary", images, title: brand.name },
  };
}

export default async function ClientLayout({ children }: { children: ReactNode }) {
  const answer = await requestBrand();
  // On our own address there is no such page.
  if (!answer) notFound();

  return <ClientBrandProvider brand={answer.brand ?? UNNAMED_BRAND}>{children}</ClientBrandProvider>;
}
