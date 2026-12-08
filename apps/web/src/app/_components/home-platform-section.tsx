"use client";

import {
  ArrowRight,
  BedDouble,
  ChefHat,
  Layers,
  Monitor,
  Moon,
  Receipt,
  Search,
  ShieldCheck,
  Smartphone,
  Store,
  Users,
  Utensils,
  Wallet,
  Wrench,
} from "@/components/icons";
import type { IconComponent } from "@/components/icons";
import Link from "next/link";
import { useRef, useState } from "react";

import CardSwap, { type CardSwapHandle } from "@/components/react-bits/card-swap";
import { useSiteConfig } from "@/components/site-config-provider";
import { HOME_FEATURE_KEYS, SOFTWARE_FEATURES, type SoftwareFeatureKey } from "@/lib/software-features";

type Tile = { Icon: IconComponent; body: string; title: string };

/*
 * Words on this page are what search engines read as "what is HostelPalika",
 * and the home page used to say only "find a hostel". Every line below is
 * something the product does today (see seo.defaults.ts → software) — no
 * counts, ratings or prices. Written for the owner first: they are the buyer.
 */
const ROLES: Tile[] = [
  {
    Icon: Store,
    body: "Rent collected, dues, expenses, occupancy and every branch in one place — with a bank-style statement and running balance you can download.",
    title: "Hostel owner & admin",
  },
  {
    Icon: ShieldCheck,
    body: "Night status, who is out, complaints and maintenance requests — on a login that opens only the warden's own work.",
    title: "Warden",
  },
  {
    Icon: ChefHat,
    body: "The weekly menu and a food-ready alert for residents, so the kitchen stops running on shouted messages.",
    title: "Cook",
  },
  {
    Icon: Users,
    body: "Pays rent by eSewa or Khalti with the proof checked, gets a receipt and a running balance, marks night status and raises complaints.",
    title: "Resident",
  },
  {
    Icon: Smartphone,
    body: "A login linked only to their child: fees, notices and safety alerts, and nothing about anyone else.",
    title: "Parent & guardian",
  },
  {
    Icon: Wrench,
    body: "Verified repair workers receive the hostel's maintenance requests on the same platform.",
    title: "Service provider",
  },
];

const OWNER_BENEFITS: Tile[] = [
  {
    Icon: Receipt,
    body: "Invoices go out every Bikram Sambat month from your rent for each room type, and dues are followed up for you.",
    title: "Rent billed on its own",
  },
  {
    Icon: Wallet,
    body: "eSewa and Khalti screenshots are read and checked against the invoice; wallet statements are matched line by line.",
    title: "Payments checked, not guessed",
  },
  {
    Icon: BedDouble,
    body: "A room and bed map you allocate from, with vacant beds always current and residents already living with you brought in at the month they paid up to.",
    title: "Rooms, beds and residents",
  },
  {
    Icon: Utensils,
    body: "Food menus, night attendance, notices, complaints and maintenance — the whole daily routine in one account.",
    title: "Daily life, not just billing",
  },
  {
    Icon: Search,
    body: "Every live hostel gets a public page with photos, rooms, rent and reviews, a pin on the map, and a place in search and Compare.",
    title: "New residents find you",
  },
  {
    Icon: ShieldCheck,
    body: "Records download as CSV for Excel, personal profiles are encrypted, and each person sees only what their role allows.",
    title: "Your records stay yours",
  },
];

function TileGrid({ columns, tiles }: { columns: string; tiles: Tile[] }) {
  return (
    <div className={`mt-6 grid gap-4 ${columns}`}>
      {tiles.map(({ Icon, body, title }) => (
        <div className="rounded-2xl border border-border bg-card p-5" key={title}>
          <span className="flex size-10 items-center justify-center rounded-xl bg-brand-teal/10 text-brand-teal">
            <Icon className="size-5" />
          </span>
          <h3 className="mt-4 text-sm font-extrabold text-foreground">{title}</h3>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{body}</p>
        </div>
      ))}
    </div>
  );
}

const FEATURE_ICON: Partial<Record<SoftwareFeatureKey, IconComponent>> = {
  billing: Receipt,
  branches: Layers,
  collection: Wallet,
  portal: Monitor,
  rooms: BedDouble,
  safety: Moon,
};

const HOME_FEATURES = HOME_FEATURE_KEYS.map(
  (key) => SOFTWARE_FEATURES.find((feature) => feature.key === key)!,
);

/** Time each card stays in front; the active row's bar fills over the same time. Runs on its own, hover or not. */
const SWAP_DELAY = 2600;

export function HomePlatformSection() {
  const { siteName } = useSiteConfig().identity;
  const swapRef = useRef<CardSwapHandle>(null);
  const [active, setActive] = useState(0);

  return (
    <section aria-labelledby="home-software-title" className="mx-auto max-w-[1448px] px-4 py-10 sm:px-6">
      <div className="grid items-center gap-8 overflow-hidden rounded-[2rem] border border-border bg-card p-6 sm:p-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div>
          <span className="text-xs font-bold uppercase tracking-wide text-brand-teal">For hostel owners</span>
          <h2
            className="mt-2 font-heading text-3xl font-extrabold leading-tight text-foreground sm:text-4xl"
            id="home-software-title"
          >
            Hostel management software for Nepal
          </h2>

          <ol className="mt-6 space-y-1">
            {HOME_FEATURES.map((feature, index) => {
              const Icon = FEATURE_ICON[feature.key] ?? Receipt;
              const on = index === active;
              return (
                <li key={feature.key}>
                  <button
                    aria-current={on ? "true" : undefined}
                    className={`relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-left transition ${on ? "bg-brand-teal/10" : "hover:bg-muted"}`}
                    onClick={() => swapRef.current?.show(index)}
                    type="button"
                  >
                    <span
                      className={`flex size-9 shrink-0 items-center justify-center rounded-lg transition ${on ? "bg-brand-teal text-white" : "bg-brand-teal/10 text-brand-teal"}`}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="text-sm font-extrabold text-foreground">{feature.label}</span>
                    {on ? (
                      <span
                        aria-hidden
                        className="hp-progress absolute inset-x-0 bottom-0 h-0.5 origin-left bg-brand-teal"
                        key={active}
                        style={{ "--progress-ms": `${SWAP_DELAY}ms` } as React.CSSProperties}
                      />
                    ) : null}
                  </button>
                  <div
                    className={`grid transition-[grid-template-rows] duration-300 ${on ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
                  >
                    <div className="overflow-hidden">
                      <p className="px-3 pb-2 pl-15 pt-1 text-sm leading-relaxed text-muted-foreground">
                        <strong className="text-foreground">{feature.title}.</strong> {feature.body}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              className="inline-flex items-center gap-2 rounded-lg bg-brand-teal px-5 py-3 text-sm font-bold text-white transition hover:brightness-105"
              href="/hostel-management-software"
            >
              See the hostel management software <ArrowRight className="size-4" />
            </Link>
            <Link
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-5 py-3 text-sm font-bold text-foreground transition hover:bg-muted"
              href="/register-hostel"
            >
              List your hostel
            </Link>
          </div>
        </div>

        <div className="relative h-[300px] sm:h-[400px] lg:h-[460px]">
          <div
            aria-hidden
            className="absolute inset-[10%] rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--brand-teal)_22%,transparent),transparent)] blur-2xl"
          />
          <CardSwap
            ariaLabel={`${siteName} screens`}
            cardDistance={48}
            delay={SWAP_DELAY}
            height={380}
            items={HOME_FEATURES.map((feature) => {
              const Icon = FEATURE_ICON[feature.key] ?? Receipt;
              return { alt: feature.alt, icon: <Icon className="size-3.5" />, image: feature.image, title: feature.label };
            })}
            onChange={setActive}
            pauseOnHover={false}
            ref={swapRef}
            speed={1.6}
            verticalDistance={52}
            width={520}
          />
        </div>
      </div>

      {/* The longer story stays in the HTML for search engines and LLM crawlers. */}
      <div className="sr-only">
        <p>
          {siteName} has two sides on one platform. Students and parents search, compare and book
          verified boys, girls and co-living hostels. Hostels run on the same platform: owners,
          wardens, cooks, residents, parents and service providers each get their own screens, so
          the register book, the rent notebook, the spreadsheet and the WhatsApp group are replaced
          by one system built around the hostel&apos;s daily life — rooms, rent, food, attendance,
          safety, expenses and records.
        </p>
        <h3>One platform, a seat for everyone in the hostel</h3>
        <TileGrid columns="" tiles={ROLES} />
        <h3>Built for the person who runs the hostel</h3>
        <p>
          Hostel owners spend the month chasing rent, checking screenshots and answering parents.
          {siteName} takes that work off the owner&apos;s desk.
        </p>
        <TileGrid columns="" tiles={OWNER_BENEFITS} />
        <Link href="/plans-pricing">Plans &amp; pricing</Link> <Link href="/features">All features</Link>
      </div>
    </section>
  );
}
