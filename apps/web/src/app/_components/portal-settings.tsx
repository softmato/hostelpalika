"use client";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { nativeShows } from "@hostel/shared/plans/native-brand";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useContext, useSyncExternalStore } from "react";

import { BrandingPanel } from "@/app/_components/branding-panel";
import { HostelSettingsArea } from "@/app/_components/hostel-admin-settings-page";
import { NotificationSettings } from "@/app/_components/notification-settings";
import { PortalPageHeader } from "@/app/_components/portal-dashboard-ui";
import { TemporaryCredentialsPanel } from "@/app/_components/temporary-credentials-panel";
import { type Section, SectionPanes } from "@/components/section-panes";
import { useClientBrand } from "@/components/site-config-provider";
import { PortalSettingsContext, SidebarStyleCards } from "@/components/sidebar-style";
import { ThemeToggle } from "@/components/theme-toggle";
import { type DateChoice, dateChoice, pickDates } from "@/lib/date-choice";
import { cn } from "@/lib/utils";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import type { OwnerNative } from "./native-branding-panel";

const NativeBrandingPanel = dynamic(() => import("./native-branding-panel"), { ssr: false });
const DATE_CHOICES: { label: string; value: DateChoice }[] = [
  { label: "Nepali", value: "BS" },
  { label: "English", value: "AD" },
];
const never = () => () => undefined;

function DatesRow() {
  const picked = useSyncExternalStore<DateChoice>(never, dateChoice, () => "BS");

  return (
    <div className="flex items-center justify-between gap-4 py-4">
      <div>
        <p className="text-[13.5px] font-semibold">Dates</p>
        <p className="text-[12.5px] text-muted-foreground">
          <span suppressHydrationWarning>Today is {formatHostelDate(new Date())}</span>. Rent months and documents stay Nepali.
        </p>
      </div>
      <div aria-label="Dates" className="flex shrink-0 rounded-full border border-border p-0.5" role="group">
        {DATE_CHOICES.map((choice) => (
          <button
            aria-pressed={picked === choice.value}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors",
              picked === choice.value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
            key={choice.value}
            onClick={() => picked !== choice.value && pickDates(choice.value)}
            type="button"
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Which sidebar, and light or dark. Also dropped into the platform's own settings page. */
export function Appearance() {
  const settings = useContext(PortalSettingsContext);

  return (
    <div className="divide-y divide-border">
      {settings?.canPickSidebar ? (
        <div className="grid gap-3 pb-5">
          <div>
            <p className="text-[13.5px] font-semibold">Sidebar</p>
            <p className="text-[12.5px] text-muted-foreground">
              How pages are listed on the left<span className="md:hidden"> on a computer screen</span>.
            </p>
          </div>
          <SidebarStyleCards onPick={settings.pickStyle} style={settings.style} />
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-4 py-4">
        <p className="text-[13.5px] font-semibold">Light or dark</p>
        <ThemeToggle />
      </div>
      <DatesRow />
    </div>
  );
}

function LinkRow({ action, href, note }: { action: string; href: string; note: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
      <p className="text-[13.5px] text-muted-foreground">{note}</p>
      <Link
        className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-[13px] font-semibold transition-colors hover:bg-muted"
        href={href}
      >
        {action}
      </Link>
    </div>
  );
}

function sectionsFor(tone: string, adminBase: string, native?: OwnerNative): Section[] {
  const appearance: Section = {
    content: <Appearance />,
    glyph: "color-palette",
    group: 1,
    id: "appearance",
    keywords: "sidebar compact open theme dark light",
    label: "Appearance",
  };
  const access = (portal: "admin" | "resident"): Section => ({
    content: <TemporaryCredentialsPanel tone={portal} />,
    glyph: "key",
    group: 0,
    id: "access",
    keywords: "temporary permanent admin co-admin login password account share",
    label: portal === "admin" ? "Admin logins" : "Access logins",
    titled: true,
  });

  const notifications: Section = {
    content: <NotificationSettings emails={tone === "resident" ? "resident" : tone === "admin" ? "staff" : null} />,
    glyph: "notifications",
    group: 0,
    id: "notifications",
    keywords: "push quiet hours mute email alerts sound",
    label: "Notifications",
  };

  if (tone === "resident") return [notifications, access("resident"), appearance];

  if (tone !== "admin") return [notifications, appearance];

  return [
    access("admin"),
    notifications,
    appearance,
    // Their own brand is on: its look is under Native Branding, and this one would change nothing.
    ...(native?.brand && nativeShows(native.brand.state)
      ? []
      : [
          {
            content: <BrandingPanel />,
            glyph: "image",
            group: 1,
            id: "branding",
            keywords: "logo name brand custom heading",
            label: "Branding",
          } as const,
        ]),
    ...(native
      ? [
          {
            content: <NativeBrandingPanel adminBase={adminBase} />,
            glyph: "globe",
            group: 1,
            id: "native-branding",
            keywords: "own app domain address name white label mail",
            label: "Native Branding",
          } as const,
        ]
      : []),
    {
      content: <HostelSettingsArea area="attendance" />,
      glyph: "location",
      group: 1,
      id: "attendance",
      keywords: "tracking night status radius ping",
      label: "Location & attendance",
    },
    {
      content: <HostelSettingsArea area="cook" />,
      glyph: "chef-hat",
      group: 1,
      id: "cook",
      keywords: "kitchen food",
      label: "Cook portal",
    },
    {
      content: <HostelSettingsArea area="community" />,
      glyph: "chatbubbles",
      group: 1,
      id: "community",
      keywords: "feed profanity posts",
      label: "Community feed",
    },
    // Owner only: both pages' routes refuse wardens (FIELD_REVIEW I6, HOSTEL_LEAVE_PLATFORM.md).
    {
      content: <LinkRow action="Open backup" href={`${adminBase}/backup`} note="Encrypted copy in your Google Drive." />,
      glyph: "shield-checkmark",
      group: 2,
      id: "backup",
      keywords: "drive export",
      label: "Backup",
    },
    {
      content: <LinkRow action="Continue" href={`${adminBase}/leave`} note="Take your hostel off and get your data." />,
      glyph: "log-out",
      group: 2,
      id: "leave",
      keywords: "delete close",
      label: `Leave ${PLATFORM_NAME}`,
    },
  ];
}

/** `/settings`: the page header every screen has, and the two panes under it. */
export function PortalSettingsPage() {
  const tone = useContext(PortalSettingsContext)?.tone ?? "admin";
  const pathname = usePathname();
  // The community is HostelPalika's: a client's own address has no page for it.
  const client = useClientBrand();
  // Answers only the hostel's owner: for anybody else there is no such section.
  const native = usePortalResource<OwnerNative>(tone === "admin" ? platformEndpoints.ownerNativeBranding : null).data ?? undefined;
  const sections = sectionsFor(tone, `${pathname.split("/admin")[0]}/admin`, native).filter((section) => !client || section.id !== "community");

  return (
    <div className="mx-auto max-w-[1448px] space-y-5">
      <PortalPageHeader
        description={tone === "admin" ? "Access, appearance, tracking, cook portal and moderation." : "Your account and this portal."}
        title="Settings"
      />
      <Suspense fallback={<SectionPanes sections={sections} />}>
        <LinkedPanes sections={sections} />
      </Suspense>
    </div>
  );
}

/** `?section=native-branding` opens that section: the package page comes back to it. */
function LinkedPanes({ sections }: { sections: Section[] }) {
  return <SectionPanes first={useSearchParams().get("section") ?? ""} sections={sections} />;
}
