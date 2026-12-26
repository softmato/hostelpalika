"use client";

import {
  ArrowRight,
  Camera,
  ChevronLeft,
  ChevronRight,
  Home,
  MapPin,
  Search,
  ShieldCheck,
  Star,
  Zap,
} from "@/components/icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import VariableProximity from "@/components/react-bits/variable-proximity";
import { useSiteConfig } from "@/components/site-config-provider";
import { browserApi } from "@/lib/browser-api";
import { parseSearchQuery } from "@/lib/search/query-parser";
import { checkAuthWithRefresh } from "@/lib/auth-check";
import { landingPathForRole } from "@/lib/route-access";
import { Role } from "@/lib/roles";

import { HeroPulseChip } from "./hero-pulse-chip";
import { useHomeEntrance } from "./use-home-entrance";
import {
  HomeClosing,
  type HomeGuide,
  HomeQuestions,
} from "./home-closing-sections";
import { HomeDailyWork } from "./home-daily-work";
import { HomeGettingStarted } from "./home-getting-started";
import { HomeJobs } from "./home-jobs";
import { HomeJourney } from "./home-journey";
import { Arrivals } from "./home-motion";
import { HomePlatformSection } from "./home-platform-section";
import { HomeRentStory } from "./home-rent-story";
import { HomeRoles } from "./home-roles";
import type { HostelSummary } from "./public-hostel-types";
import { HostelCard, PublicShell } from "./shared";

/** Outline of the room photo in the artwork's own 1671×941 coordinates. */
const BLOB_PATH =
  "M1760 192C1733 193 1645 193 1600 197C1555 201 1516 212 1490 217C1463 222 1456 222 1442 226C1428 229 1418 233 1404 238C1390 244 1372 251 1356 257C1340 264 1323 272 1309 279C1294 286 1283 292 1270 300C1257 308 1243 319 1232 328C1220 337 1211 346 1202 356C1194 367 1185 379 1178 390C1172 401 1167 410 1164 423C1161 437 1160 457 1160 471C1160 486 1162 495 1165 510C1168 524 1173 543 1180 557C1186 572 1193 583 1203 595C1214 608 1229 621 1242 633C1255 646 1268 658 1281 671C1293 684 1306 699 1319 709C1331 719 1344 725 1357 733C1369 740 1380 748 1394 755C1409 762 1424 768 1442 774C1459 780 1480 787 1499 789C1518 791 1538 788 1556 786C1575 785 1594 783 1610 780C1626 777 1625 772 1650 770C1675 768 1742 770 1760 770Z";
const CITY_PATH =
  "M-40 262C140 252 330 258 470 300C580 335 625 430 575 520C535 595 430 650 300 690C200 700 80 672 -40 650Z";
const LEAF = "M0 0C20-30 60-35 80-25C70 5 30 20 0 0Z";

const HERO_POINTS = [
  { Icon: ShieldCheck, body: "Only genuine hostels, verified by our team.", title: "Verified Listings" },
  { Icon: Camera, body: "See actual rooms and facilities before you book.", title: "Real Photos" },
  { Icon: Star, body: "Real feedback from real residents.", title: "Honest Reviews" },
  { Icon: Zap, body: "No hidden charges. Just fair prices.", title: "Transparent Pricing" },
] as const;

const DASHBOARD_ROLES = new Set([
  Role.SUPERADMIN,
  Role.PLATFORM_MODERATOR,
  Role.HOSTEL_ADMIN,
  Role.WARDEN,
  Role.RESIDENT,
  Role.GUARDIAN,
]);

function SectionHeading({
  title,
  subtitle,
  action,
  actionHref,
}: {
  title: string;
  subtitle: string;
  action?: string;
  actionHref?: string;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div>
        <h2 className="type-head font-heading font-extrabold text-foreground">{title}</h2>
        <p className="type-body mt-1 text-muted-foreground">{subtitle}</p>
      </div>
      {action && actionHref ? (
        <Link
          className="type-body inline-flex min-h-11 shrink-0 items-center gap-1.5 font-bold text-brand-teal hover:underline"
          href={actionHref}
        >
          {action} <ArrowRight aria-hidden className="size-4" />
        </Link>
      ) : null}
    </div>
  );
}

/**
 * One row of hostel cards. Every row on this page is a slice of the same
 * server-rendered set, so they share one empty treatment — a row that simply
 * renders nothing reads as a broken page.
 *
 * Scrolls sideways and snaps to a card edge, like the app's home rows. Four
 * cards fill the width on desktop, where arrows stand in for the swipe a mouse
 * cannot make; the bleed past the page gutter shows the next card peeking.
 */
function HostelRow({
  emptyLabel,
  hostels,
}: {
  emptyLabel: string;
  hostels: HostelSummary[];
}) {
  if (hostels.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  // Two lines once there is more than one line's worth, each scrolling on its own.
  if (hostels.length <= 4) return <HostelScroller hostels={hostels} />;

  const half = Math.ceil(hostels.length / 2);

  return (
    <div className="space-y-4">
      <HostelScroller hostels={hostels.slice(0, half)} />
      <HostelScroller hostels={hostels.slice(half)} />
    </div>
  );
}

function HostelScroller({ hostels }: { hostels: HostelSummary[] }) {
  const scroller = useRef<HTMLDivElement>(null);

  const scroll = (direction: 1 | -1) => {
    const row = scroller.current;
    if (!row) return;

    row.scrollBy({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      left: direction * row.clientWidth * 0.9,
    });
  };

  const arrow = "absolute top-[5.5rem] z-10 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface/95 text-foreground shadow-md transition hover:text-brand-teal lg:flex";

  return (
    <div className="relative">
      {/* py-2 keeps the card's hover lift and shadow inside the scroll box. */}
      <div
        className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-5 overflow-x-auto px-4 py-2 sm:-mx-6 sm:scroll-px-6 sm:px-6"
        ref={scroller}
      >
        {hostels.map((hostel) => (
          <div
            className="w-[82%] shrink-0 snap-start sm:w-[calc((100%-1.25rem)/2)] lg:w-[calc((100%-3.75rem)/4)]"
            key={hostel.id}
          >
            <HostelCard hostel={hostel} />
          </div>
        ))}
      </div>
      {hostels.length > 4 ? (
        <>
          <button aria-label="Previous hostels" className={`${arrow} -left-3`} onClick={() => scroll(-1)} type="button">
            <ChevronLeft className="size-4" />
          </button>
          <button aria-label="More hostels" className={`${arrow} -right-3`} onClick={() => scroll(1)} type="button">
            <ChevronRight className="size-4" />
          </button>
        </>
      ) : null}
    </div>
  );
}

type HomeProps = { guides: HomeGuide[]; hostels: HostelSummary[] };

function PublicHomePageContent({ guides, hostels }: HomeProps) {
  const router = useRouter();
  useHomeEntrance();
  const { hero } = useSiteConfig();
  const [searchVal, setSearchVal] = useState("");
  const [searching, setSearching] = useState(false);

  /**
   * Resolve the typed sentence into listing filters before navigating.
   * Keyword detection answers most queries server-side for free; only what it
   * cannot explain reaches the LLM, and only while the visitor has quota. Any
   * failure just falls through to a plain ?search= deep link, so the button
   * never dead-ends.
   */
  const runSearch = useCallback(async () => {
    const query = searchVal.trim();
    if (!query) {
      router.push("/hostels");
      return;
    }

    // Same keyword parser the API runs first. When it is confident the server
    // would return exactly these filters, so skip the round-trip entirely.
    const keyword = parseSearchQuery(query);
    const go = (filters: Record<string, unknown>) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value !== undefined && value !== null && value !== "") {
          params.set(key, String(value));
        }
      }
      // The listing page ANDs `search` with every other filter rather than
      // just displaying it, so it must only carry a term the parse actually
      // resolved to free text (a hostel/college name it couldn't place
      // elsewhere). When the sentence resolved to structured filters instead
      // (area, facility, budget, ...), those already explain the query —
      // layering the raw sentence back in as a literal substring match would
      // just cancel them out (e.g. "hostel near Ghattekulo" correctly
      // resolves to area=Ghattekulo, but re-adding the full sentence as
      // search text means no hostel's name/area contains that exact phrase).
      if (params.has("q")) {
        params.set("search", String(filters.q));
        params.delete("q");
      }

      router.push(`/hostels?${params.toString()}`);
    };

    if (keyword.confidence >= 0.6) {
      go(keyword.filters);
      return;
    }

    setSearching(true);
    try {
      // The LLM fallback can be slow; never hold the visitor longer than this.
      const { filters } = await browserApi<{ filters: Record<string, unknown> }>(
        "/api/v1/public/search/parse",
        {
          body: JSON.stringify({ query }),
          method: "POST",
          signal: AbortSignal.timeout(2500),
        },
      );
      go(filters);
    } catch {
      go(keyword.filters);
    } finally {
      setSearching(false);
    }
  }, [router, searchVal]);

  useEffect(() => {
    router.prefetch("/hostels");
  }, [router]);

  useEffect(() => {
    async function redirectIfDashboardRole() {
      try {
        const response = await checkAuthWithRefresh();
        if (!response.ok) return;
        const payload = await response.json().catch(() => null);
        if (!payload?.success) return;
        const role = payload.data.user.role as Role;
        if (DASHBOARD_ROLES.has(role)) {
          const path = landingPathForRole(role);
          if (path) router.replace(path);
        }
      } catch {
        // not authenticated — stay on page
      }
    }
    void redirectIfDashboardRole();
  }, [router]);

  const byRating = useMemo(
    () =>
      [...hostels].sort(
        (a, b) =>
          Number(Boolean(a.isDemoData)) - Number(Boolean(b.isDemoData)) ||
          b.rating - a.rating ||
          b.reviews - a.reviews,
      ),
    [hostels],
  );

  const featuredRow = useMemo(() => byRating.slice(0, 12), [byRating]);
  // Last three words of the headline carry the green, on their own line.
  const heroWords = hero.headline.trim().split(/\s+/);
  const heroSplit = heroWords.length > 4 ? heroWords.length - 3 : heroWords.length;
  const heroHead = heroWords.slice(0, heroSplit).join(" ");
  const heroTail = heroWords.slice(heroSplit).join(" ");
  const heroTextRef = useRef<HTMLDivElement>(null);

  return (
    <PublicShell>
      {/* `home-type` (globals.css): every heading in the Plans & Pricing title's face. */}
      <div className="home-type">
        <Arrivals />
        <section className="relative w-full overflow-hidden bg-background -mt-16">
          {/* Artwork drawn as SVG: the photo is clipped by a real path and the mint waves,
              outline and leaves take the brand colour, so nothing is cropped and both themes sit clean. */}
          <svg
            aria-hidden
            data-home-entrance="art-left"
            className="pointer-events-none absolute bottom-0 left-0 hidden lg:block"
            style={{ width: "32vw", maxWidth: 620 }}
            viewBox="0 250 640 691"
          >
            <defs>
              <clipPath id="home-hero-city-clip">
                <path d={CITY_PATH} />
              </clipPath>
            </defs>
            <image clipPath="url(#home-hero-city-clip)" height="510" href="/home/hero-city.webp" width="640" x="0" y="250" className="dark:brightness-75" />
            <g transform="translate(50 770) rotate(60)"><path d={LEAF} className="hero-leaf fill-brand-teal/70" style={{ animationDuration: "6.5s" }} /></g>
          </svg>
          <svg
            aria-hidden
            data-home-entrance="art-right"
            className="pointer-events-none absolute right-0 top-0 hidden lg:block"
            style={{ width: "28vw", maxWidth: 560 }}
            viewBox="1100 0 571 941"
          >
            <defs>
              <clipPath id="home-hero-blob">
                <path d={BLOB_PATH} />
              </clipPath>
            </defs>
            <path d="M1671 0C1620 80 1560 165 1470 198C1450 205 1440 212 1425 217L1671 195Z" className="fill-brand-teal/15" />
            <image clipPath="url(#home-hero-blob)" height="680" href="/home/hero-room.webp" width="571" x="1100" y="150" className="dark:brightness-90" />
            <g transform="translate(1400 150) rotate(-35)"><path d={LEAF} className="hero-leaf fill-brand-teal/70" style={{ animationDelay: "-2s", animationDuration: "5.5s" }} /></g>
            <g transform="translate(1470 850) rotate(-30) scale(.8)"><path d={LEAF} className="hero-leaf fill-brand-teal/70" style={{ animationDelay: "-4s", animationDuration: "7.5s" }} /></g>
          </svg>
          <div className="relative z-10 mx-auto flex max-w-[1448px] flex-col items-center px-4 pb-6 pt-28 text-center sm:px-6 sm:pt-32 lg:pt-36">
            <div data-home-entrance="chip">
              <HeroPulseChip />
            </div>
            <div data-home-entrance="headline" className="mt-6 flex w-full max-w-4xl flex-col items-center" ref={heroTextRef}>
              <h1 className="font-heading text-[2.4rem] font-extrabold leading-[1.1] text-foreground sm:text-6xl lg:text-[68px]">
                <VariableProximity
                  containerRef={heroTextRef}
                  falloff="gaussian"
                  fromFontVariationSettings="'wght' 640"
                  label={heroHead}
                  radius={110}
                  scale={1.06}
                  toColor="var(--brand-teal)"
                  toFontVariationSettings="'wght' 800"
                />
                {heroTail ? <span className="sr-only"> {heroTail}</span> : null}
              </h1>
              {heroTail ? (
                <div
                  aria-hidden
                  className="-mt-1 w-full font-heading text-brand-teal"
                  style={{ height: "clamp(3.4rem, 8.4vw, 5.8rem)" }}
                >
                  <div className="flex h-full items-center justify-center whitespace-nowrap font-extrabold leading-none">
                    <VariableProximity
                      containerRef={heroTextRef}
                      falloff="gaussian"
                      fontSize="clamp(2.4rem, 6.2vw, 4.25rem)"
                      fromFontVariationSettings="'wght' 800"
                      label={heroTail}
                      radius={110}
                      scale={1.06}
                      toColor="#2fbf71"
                      toFontVariationSettings="'wght' 800"
                    />
                  </div>
                </div>
              ) : null}
              <p className="type-lead mt-4 max-w-2xl text-muted-foreground">
                <VariableProximity
                  containerRef={heroTextRef}
                  fromFontVariationSettings="'wght' 400"
                  label={hero.subheadline}
                  radius={90}
                  toFontVariationSettings="'wght' 700"
                />
              </p>
            </div>

            <div data-home-entrance="search" className="mt-8 w-full max-w-2xl sm:mt-10">
              <div className="mx-auto mb-3 flex w-fit items-center gap-1 rounded-full border border-border bg-card/80 p-1 backdrop-blur">
                <span className="inline-flex items-center gap-2 rounded-full bg-brand-teal px-4 py-2 text-sm font-bold text-white">
                  <Search className="size-4" /> Search Hostels
                </span>
                <Link
                  className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold text-foreground transition hover:bg-muted"
                  href="/register-hostel"
                >
                  <Home className="size-4" /> List Your Hostel
                </Link>
              </div>
              <div className="flex items-center gap-2 rounded-full border border-border bg-card p-1.5 pl-5 shadow-lg shadow-black/10 transition focus-within:border-brand-teal focus-within:ring-4 focus-within:ring-brand-teal/15">
                <MapPin className="size-5 shrink-0 text-brand-teal" />
                <input
                  aria-label="Search hostels"
                  className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground sm:text-base"
                  onChange={(e) => setSearchVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void runSearch();
                  }}
                  placeholder={hero.searchPlaceholder}
                  value={searchVal}
                />
                <button
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-brand-teal px-5 text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-70 sm:px-8"
                  disabled={searching}
                  onClick={() => void runSearch()}
                  type="button"
                >
                  <Search className="size-4" />
                  <span className="hidden sm:inline">{searching ? "Searching…" : "Search"}</span>
                </button>
              </div>
            </div>

            <div data-home-entrance="trust" className="mt-6 flex w-full max-w-4xl flex-wrap justify-center gap-2">
              {HERO_POINTS.map(({ Icon, body, title }) => (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-3.5 py-1.5 type-note font-bold text-foreground backdrop-blur"
                  key={title}
                  title={body}
                >
                  <Icon className="size-3.5 text-brand-teal" />
                  {title}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-[1448px] px-4 pb-14 pt-4 sm:px-6">
          <SectionHeading
            action="View all hostels"
            actionHref="/hostels"
            subtitle="Stay with confidence — real photos, verified details and transparent pricing."
            title="Featured hostels"
          />
          <HostelRow
            emptyLabel="No hostels are published yet. Check back soon."
            hostels={featuredRow}
          />
        </section>

        <HomePlatformSection />
        <HomeRentStory />
        <HomeDailyWork />
        <HomeRoles />
        <HomeGettingStarted />
        <HomeJobs />
        <HomeJourney />
        <HomeQuestions guides={guides} />
        <HomeClosing />
      </div>
    </PublicShell>
  );
}

export function PublicHomePage({ guides, hostels }: HomeProps) {
  return (
    <Suspense fallback={null}>
      <PublicHomePageContent guides={guides} hostels={hostels} />
    </Suspense>
  );
}
