import Image from "next/image";
import type { ReactNode } from "react";

import {
  BadgeCheck,
  Building2,
  Layers,
  Monitor,
  Moon,
  Receipt,
  ShieldCheck,
  Smartphone,
} from "@/components/icons";
import { SmokeCanvas } from "@/components/smoke-canvas";
import { cn } from "@/lib/utils";

const FLOATS = [
  { Icon: Receipt, label: "Bills raised every BS month", pos: "left-0 top-[6%] lg:-left-6" },
  { Icon: BadgeCheck, label: "eSewa proof checked", pos: "right-0 top-[2%] lg:-right-4" },
  { Icon: Layers, label: "All branches in one view", pos: "bottom-[10%] left-[4%] hidden sm:flex" },
  { Icon: Moon, label: "Who is in tonight", pos: "bottom-[2%] right-[6%] hidden sm:flex" },
] as const;

const SCALE = [
  { Icon: Building2, title: "Any size", body: "A small house or a big hostel" },
  { Icon: Layers, title: "Branches", body: "Many buildings, one Overall view" },
  { Icon: Monitor, title: "Owner portal", body: "Run it from anywhere on the web" },
  { Icon: Smartphone, title: "Android app", body: "A screen for every role" },
] as const;

/**
 * The owner software page's first screen: Softmato's green smoke behind the
 * headline and the real portal + app mockup, with the product's facts floating
 * round it. Words stay few — the explorer below explains each feature.
 */
export function SoftwareHero({
  actions,
  crumbs,
  headline,
  subtitle,
  trialDays,
}: {
  actions: ReactNode;
  crumbs: ReactNode;
  headline: string;
  subtitle: string;
  trialDays: number;
}) {
  const words = headline.trim().split(/\s+/);
  const last = words.pop();

  return (
    <section className="relative isolate overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(60%_55%_at_65%_45%,color-mix(in_srgb,var(--primary)_18%,transparent),transparent_75%)]"
      >
        <SmokeCanvas className="size-full [mask-image:linear-gradient(to_bottom,transparent,#000_10%,#000_78%,transparent)]" />
      </div>

      <div className="mx-auto w-full max-w-[1200px] px-4 pb-14 pt-8 sm:px-6 lg:pb-20">
        {crumbs}

        <div className="mt-4 grid items-center gap-10 lg:grid-cols-[1fr_1.15fr]">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-background/70 px-3 py-1 text-sm font-semibold text-primary backdrop-blur">
              <ShieldCheck className="size-4" />
              For private hostel owners
            </p>
            <h1 className="mt-5 font-heading text-4xl font-bold leading-[1.05] tracking-tight text-foreground sm:text-5xl lg:text-[3.5rem]">
              {words.join(" ")}{" "}
              <span className="whitespace-nowrap rounded-xl bg-primary px-2.5 text-primary-foreground">
                {last}
              </span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">{subtitle}</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">{actions}</div>
            <p className="mt-4 text-sm font-semibold text-primary">
              Free for the first {trialDays} days, nothing to pay
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-semibold text-foreground">
              <span className="inline-flex items-center gap-2">
                <span className="flex -space-x-1.5">
                  {(["esewa", "khalti"] as const).map((wallet) => (
                    <Image
                      alt={wallet === "esewa" ? "eSewa" : "Khalti"}
                      className="size-6 rounded-full bg-white ring-2 ring-background"
                      height={24}
                      key={wallet}
                      src={`/payment-logos/${wallet}.png`}
                      width={24}
                    />
                  ))}
                </span>
                eSewa &amp; Khalti
              </span>
              <span aria-hidden className="text-border">
                |
              </span>
              <span>Bikram Sambat billing</span>
              <span aria-hidden className="text-border">
                |
              </span>
              <span>Web + Android</span>
            </div>
          </div>

          <figure className="relative mx-auto w-full max-w-[640px]">
            <Image
              alt="HostelPalika hostel owner dashboard on a laptop and the owner app on a phone"
              className="h-auto w-full drop-shadow-2xl"
              height={1024}
              priority
              sizes="(min-width: 1024px) 640px, 100vw"
              src="/mockups/warden-dashboard.webp"
              width={1536}
            />
            {FLOATS.map(({ Icon, label, pos }, index) => (
              <span
                aria-hidden
                className={cn(
                  "hp-float absolute flex items-center gap-2 rounded-full border border-border bg-background/90 px-3 py-1.5 text-xs font-semibold text-foreground shadow-lg backdrop-blur sm:text-sm",
                  pos,
                )}
                key={label}
                style={{ "--float-delay": `${index * -1.1}s` } as React.CSSProperties}
              >
                <span className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Icon className="size-3.5" />
                </span>
                {label}
              </span>
            ))}
          </figure>
        </div>

        <ul className="mt-12 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {SCALE.map(({ Icon, body, title }) => (
            <li
              className="flex items-center gap-3 rounded-2xl border border-border bg-background/75 p-4 backdrop-blur"
              key={title}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <Icon className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-foreground">{title}</span>
                <span className="block text-xs leading-snug text-muted-foreground">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
