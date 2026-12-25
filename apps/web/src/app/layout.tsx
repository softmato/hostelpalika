import type { Metadata } from "next";
import { Geist, Geist_Mono, Manrope, Open_Sans } from "next/font/google";

import {
  PLATFORM_NAME,
  PLATFORM_VENDOR,
  PLATFORM_VENDOR_URL,
} from "@hostel/shared/brand/brand";

import { MediaViewerProvider } from "@/components/media-viewer";
import { NotificationSoundListener } from "@/components/notification-sound-listener";
import { QueryProvider } from "@/components/query-provider";
import { SiteConfigProvider } from "@/components/site-config-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { ResidencyInvitePrompt } from "@/components/residency-invite-prompt";
import { DocumentViewer } from "@/components/document-viewer";
import { Toaster } from "@/components/toaster";
import { CLIENT_BOOT } from "@/lib/client-brand";
import { SEO_LOCALE } from "@/lib/seo";
import { loadSeo, resolveSeoPage } from "@/lib/seo-config";
import { siteUrl } from "@/lib/site";
import { loadClientSiteConfig } from "@/lib/site-config-server";

import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const openSans = Open_Sans({
  subsets: ["latin"],
  variable: "--font-open-sans",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The amount font: every money figure (and every `tabular-nums` number) is set in it, see globals.css.
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope" });

/**
 * Site-wide defaults every page starts from. Pages replace the title,
 * description, canonical and card through `pageMetadata`; what stays from here
 * is the brand, the publisher, the crawler directives and the verification tags
 * pasted into Website Config → SEO.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { fill, seo } = await loadSeo();
  const home = resolveSeoPage(seo, "home", fill);

  return {
    applicationName: PLATFORM_NAME,
    // iPhone has no App Store build yet: Add to Home Screen opens the site
    // full screen, with its own name under the icon.
    appleWebApp: { capable: true, statusBarStyle: "default", title: PLATFORM_NAME },
    authors: [{ name: PLATFORM_VENDOR, url: PLATFORM_VENDOR_URL }],
    category: "business",
    creator: PLATFORM_VENDOR,
    description: home.description,
    keywords: seo.keywords,
    metadataBase: new URL(siteUrl()),
    openGraph: {
      description: home.description,
      images: [{ alt: PLATFORM_NAME, height: 630, url: "/og", width: 1200 }],
      locale: SEO_LOCALE,
      siteName: PLATFORM_NAME,
      title: home.title,
      type: "website",
    },
    publisher: PLATFORM_VENDOR,
    robots: {
      follow: true,
      googleBot: {
        follow: true,
        index: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
      index: true,
    },
    title: {
      default: home.title,
      template: `%s · ${PLATFORM_NAME}`,
    },
    twitter: {
      card: "summary_large_image",
      description: home.description,
      images: ["/og"],
      title: home.title,
    },
    verification: {
      google: seo.verification.google || undefined,
      other: seo.verification.bing ? { "msvalidate.01": seo.verification.bing } : undefined,
    },
  };
}

/*
 * The same window the public layout uses, for every route under this one. A
 * portal page that is otherwise static — `/team/register` is — was prerendered
 * once at build and kept that build's site config until the next deploy, so a
 * plan repriced in Website Config never reached the agent's plan picker.
 * A day (`PAGE_REVALIDATE` in lib/server-api.ts; a segment export must be a
 * literal): config saves clear every page on demand, so the window is only a
 * fallback, and each re-render of ~700 pages is CPU.
 */
export const revalidate = 86400;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Loaded here rather than per route group so portals, auth screens, and the
  // marketing site all read branding from the same admin-owned source.
  const siteConfig = await loadClientSiteConfig();

  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${openSans.variable} ${geistMono.variable} ${manrope.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* Arms the homepage entrance (globals.css) before first paint, and only
            for a real document load of "/" — not a back/forward restore. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var n=performance.getEntriesByType("navigation")[0];if(n&&location.pathname==="/"&&new URL(n.name).pathname==="/"&&n.type!=="back_forward")document.documentElement.setAttribute("data-home-entrance","")})()`,
          }}
        />
        {/* The same for the opening of /native-branding (`native-intro.tsx`). Gone if the page takes too long to wake up. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var r=document.documentElement;if(location.pathname!=="/native-branding"||location.hash)return;r.setAttribute("data-native-intro","");setTimeout(function(){if(r.dataset.nativeIntro==="")r.removeAttribute("data-native-intro")},${process.env.NODE_ENV === "production" ? 4000 : 15000})})()`,
          }}
        />
        {/*
          Re-applies the saved theme before first paint, so a refresh does not
          flash light — and, inside a hostel's portals, its Custom Branding
          theme (`useHostelTheme`), so it does not flash green. On a client's own
          address it is their colour everywhere and their name in the tab, from
          the cookie `proxy.ts` leaves (`lib/client-brand.ts`).
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var d=document.documentElement;if(localStorage.getItem("theme")==="dark")d.classList.add("dark");var t=JSON.parse(localStorage.getItem("hostel-theme")||"null");var s=location.pathname.split("/");if(t&&t.id&&(["hostel-admin","resident","cook","guardian","unlock"].indexOf(s[1])>-1||s[2]==="admin")){for(var k in t.vars)d.style.setProperty(k,t.vars[k]);d.dataset.hostelTheme=t.id}}catch(e){}${CLIENT_BOOT}`,
          }}
        />
        <ThemeProvider>
          <QueryProvider>
            <SiteConfigProvider config={siteConfig}>
              {/* Any screen can open images or videos full-screen from here. */}
              <MediaViewerProvider>{children}</MediaViewerProvider>
            </SiteConfigProvider>
          </QueryProvider>
          {/* Global feedback surface: live upload progress + one-shot toasts. */}
          <Toaster />
          <DocumentViewer />
          {/* Plays our tone for a push when a tab is open to play it. */}
          <NotificationSoundListener />
          {/* "Your hostel added you as a resident" — asked once, on any page. */}
          <ResidencyInvitePrompt />
        </ThemeProvider>
      </body>
    </html>
  );
}
