import Link from "next/link";

import { ArrowRight, Building2, Layers, Users } from "@/components/icons";
import SideRays from "@/components/react-bits/side-rays";

const SIZES = [
  {
    Icon: Building2,
    title: "A small hostel",
    body: "The owner runs it all from one phone — rooms, residents and rent. Bills go out on their own.",
  },
  {
    Icon: Users,
    title: "A big hostel",
    body: "Wardens and cooks get their own logins with only the permissions you give. You watch it all live.",
  },
  {
    Icon: Layers,
    title: "Many branches",
    body: "Each branch keeps its own rooms, rent, staff and payout account. Overall puts them side by side, with one plan bill.",
  },
] as const;

const ANYWHERE = [
  "Web portal for the desk",
  "Android app for the phone",
  "Live notifications",
  "PDF & CSV exports",
  "PIN & fingerprint lock",
];

/**
 * "Can it handle my hostel?" answered for every size, on a dark band lit by
 * SideRays in the brand greens (WebGL2; without it the band is plain dark).
 */
export function SoftwareScaleBand() {
  return (
    <section
      aria-labelledby="scale-title"
      className="relative isolate mt-20 overflow-hidden rounded-3xl bg-neutral-950 px-5 py-12 text-white sm:px-10 sm:py-16"
      id="scale"
    >
      <SideRays
        className="-z-10"
        style={{ position: "absolute", inset: 0 }}
        density={6}
        dust={0.35}
        intensity={1.8}
        origin="top-right"
        rayColor1="#12a95d"
        rayColor2="#d8f5e5"
        blend={0.35}
        speed={1.6}
        spread={2.2}
      />
      <p className="text-sm font-semibold text-[#12a95d]">Small to large</p>
      <h2 className="mt-1 max-w-2xl font-heading text-2xl font-bold tracking-tight sm:text-4xl" id="scale-title">
        One hostel or a group of branches — run it from anywhere
      </h2>

      <ul className="mt-10 grid gap-4 md:grid-cols-3">
        {SIZES.map(({ Icon, body, title }) => (
          <li className="rounded-2xl border border-white/10 bg-white/[0.06] p-6 backdrop-blur-md" key={title}>
            <span className="flex size-11 items-center justify-center rounded-xl bg-[#12a95d] text-white">
              <Icon className="size-5" />
            </span>
            <h3 className="mt-4 font-heading text-lg font-bold">{title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-white/70">{body}</p>
          </li>
        ))}
      </ul>

      <div className="mt-8 flex flex-wrap items-center gap-2">
        {ANYWHERE.map((label) => (
          <span
            className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-semibold text-white/85"
            key={label}
          >
            {label}
          </span>
        ))}
        <Link
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-bold text-neutral-950 transition hover:bg-white/90"
          href="/plans-pricing"
        >
          Plans for every size
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </section>
  );
}
