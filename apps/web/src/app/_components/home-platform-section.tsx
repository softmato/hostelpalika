"use client";

import Image from "next/image";
import Link from "next/link";
import { type CSSProperties, type PointerEvent, type ReactNode, useRef, useState } from "react";

import { ArrowRight, Check } from "@/components/icons";
import { HOME_FEATURE_KEYS, SOFTWARE_FEATURES, type SoftwareFeatureKey } from "@/lib/software-features";
import { cn } from "@/lib/utils";

import { HOME_LOOK, HomePhone } from "./home-shots";
import { Laptop, LaptopFrame, NativeScreen, Phone } from "./native-screen";

const PANELS = HOME_FEATURE_KEYS.map(
  (key) => SOFTWARE_FEATURES.find((feature) => feature.key === key)!,
);

/** The wide screen is there only while its panel is open (`data-on`). */
const BACK = "transition-opacity duration-500 lg:opacity-0 lg:in-data-on:opacity-100";
const WIDE = "absolute left-0 top-1/2 w-[88%] -translate-y-1/2 pl-[4%]";
const FRONT = "absolute bottom-[7%] right-[3%] w-[clamp(120px,27%,175px)] drop-shadow-2xl";

/**
 * The two real screens of a panel: the wide one behind, the phone in front. Each pair comes
 * from one hostel's records, so the numbers on both agree.
 */
const SCREENS: Partial<Record<SoftwareFeatureKey, ReactNode>> = {
  portal: (
    <>
      <Laptop
        alt="Payments on the web portal: collected, still due, the balance now and each resident’s rent"
        className={cn(BACK, WIDE)}
        id="admin-laptop"
        look={HOME_LOOK}
        sizes="(min-width: 1024px) 620px, 80vw"
      />
      <Phone alt="The same hostel in the app" className={FRONT} id="admin-phone" look={HOME_LOOK} sizes="190px" />
    </>
  ),
  billing: (
    <>
      <div className={cn(BACK, "absolute left-[4%] top-[9%] w-[66%] overflow-hidden rounded-xl shadow-[0_24px_60px_-28px_rgba(0,0,0,0.5)] ring-1 ring-black/10")}>
        <NativeScreen alt="A resident’s statement: a rent bill for each month, paid" id="statement" look={HOME_LOOK} sizes="(min-width: 1024px) 420px, 60vw" />
      </div>
      <Phone alt="One month’s rent bill in the resident’s app" className={FRONT} id="bill" look={HOME_LOOK} sizes="190px" />
    </>
  ),
  collection: (
    <>
      <HomePhone
        alt="Residents who still owe this month’s rent"
        className={cn(BACK, "absolute left-[22%] top-[9%] w-[clamp(130px,33%,215px)] drop-shadow-xl")}
        shot="dues"
      />
      <HomePhone alt="Collecting NPR 11,000 in the app by cash, QR, eSewa, Khalti or bank" className={FRONT} shot="collect" />
    </>
  ),
  listing: (
    <>
      <LaptopFrame className={cn(BACK, WIDE)}>
        <Image alt="Hostels in Nepal on HostelPalika, with photos, free beds and rent" className="h-auto w-full rounded-[1cqw]" height={1000} sizes="(min-width: 1024px) 620px, 80vw" src="/home/listing-web.webp" width={1600} />
      </LaptopFrame>
      <HomePhone alt="The same hostels in the app" className={FRONT} shot="find" />
    </>
  ),
};

/**
 * The product, one large screen at a time. On a desktop the panel the reader
 * points at, clicks or tabs to opens wide while the others narrow to the phone
 * in their picture. Nothing moves on a timer. On a phone the same panels are a
 * row to swipe, each with its full text.
 */
export function HomePlatformSection() {
  const [active, setActive] = useState(0);
  const hoverTimer = useRef<number | undefined>(undefined);

  // A short pause, so sweeping the mouse across the row does not open every panel.
  const openOnHover = (event: PointerEvent, index: number) => {
    if (event.pointerType !== "mouse") return;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setActive(index), 110);
  };

  return (
    <section
      aria-labelledby="home-software-title"
      className="home-screen py-16"
    >
      <div className="mx-auto w-full max-w-[1448px] px-4 sm:px-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
        <div>
          <h2
            className="type-title font-heading font-extrabold text-foreground"
            id="home-software-title"
          >
            <span className="home-sweep">Hostel management software</span>{" "}
            <span className="text-muted-foreground">
              <span className="home-sweep" style={{ "--i": 1 } as CSSProperties}>
                made for Nepal.
              </span>
            </span>
          </h2>
          <p className="home-rise type-lead mt-3 text-muted-foreground">
            Rent, rooms, food and staff in one account, on the phone and in any web browser.
          </p>
        </div>
        <Link
          className="home-rise inline-flex min-h-12 w-fit shrink-0 items-center gap-2 rounded-lg bg-brand-teal px-6 text-base font-bold text-white transition hover:brightness-105 active:scale-[0.97]"
          href="/register-hostel"
        >
          Register your hostel <ArrowRight aria-hidden className="size-5" />
        </Link>
      </div>

      <ul
        className="no-scrollbar -mx-4 mt-8 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:h-[clamp(380px,60svh,600px)] lg:gap-4 lg:overflow-visible lg:px-0"
        onPointerLeave={() => window.clearTimeout(hoverTimer.current)}
      >
        {PANELS.map((feature, index) => {
          const on = index === active;
          return (
            <li
              className={cn(
                "home-deal relative flex w-[86%] shrink-0 snap-start flex-col overflow-hidden rounded-3xl bg-muted sm:w-[70%] lg:h-full lg:w-auto lg:min-w-0 lg:shrink lg:basis-0",
                on ? "lg:grow-[5]" : "lg:grow",
              )}
              data-on={on || undefined}
              key={feature.key}
              style={{ "--i": index } as CSSProperties}
              onPointerEnter={(event) => openOnHover(event, index)}
            >
              <button
                aria-label={`Show ${feature.label}`}
                aria-pressed={on}
                className="relative block h-[230px] w-full shrink-0 cursor-pointer rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-teal sm:h-[360px] lg:absolute lg:inset-0 lg:h-full"
                onClick={() => setActive(index)}
                onFocus={() => setActive(index)}
                type="button"
              >
                {/* Pinned to the right edge: a narrow panel frames the phone, a wide one the big screen too. */}
                <span className="home-drift absolute inset-y-0 right-0 block w-full lg:w-[min(34.5vw,90svh,530px)]">{SCREENS[feature.key]}</span>
              </button>

              <div className="pointer-events-none relative flex flex-col p-6 pt-2 lg:h-full lg:p-7">
                <h3
                  className={cn(
                    "type-card origin-top-left font-heading font-bold text-foreground lg:transition-[font-size] lg:duration-500 motion-reduce:transition-none",
                    on ? "lg:type-head" : "lg:type-item",
                  )}
                >
                  {feature.label}
                </h3>
                {/* A fixed width on desktop, so the words never re-wrap while the panel opens. */}
                <div
                  className={cn(
                    "mt-2 lg:mt-3 lg:w-[min(21vw,18.5rem)] lg:transition-opacity lg:duration-300",
                    on ? "lg:opacity-100 lg:delay-200" : "lg:invisible lg:opacity-0",
                  )}
                >
                  <p className="type-lead text-muted-foreground">{feature.title}.</p>
                  <ul className="mt-5 grid gap-3">
                    {feature.points.map((point) => (
                      <li className="type-body flex items-start gap-2.5 font-semibold text-foreground" key={point}>
                        <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-teal text-white">
                          <Check aria-hidden className="size-3" />
                        </span>
                        {point}
                      </li>
                    ))}
                  </ul>
                  <Link
                    className="pointer-events-auto mt-3 inline-flex min-h-11 items-center type-body gap-1.5 font-bold text-foreground underline-offset-4 hover:underline"
                    href={feature.href}
                  >
                    More about {feature.label.toLowerCase()} <ArrowRight aria-hidden className="size-4" />
                  </Link>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <Link
        className="mt-4 inline-flex min-h-11 w-fit items-center type-body gap-1.5 font-bold text-foreground underline-offset-4 hover:underline"
        href="/hostel-management-software"
      >
        See everything the hostel management software does <ArrowRight aria-hidden className="size-4" />
      </Link>
      </div>
    </section>
  );
}
