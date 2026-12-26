"use client";

import { mix } from "@hostel/shared/brand/themes";
import { type ReactNode, useState } from "react";

import { HostelMark, type NativeLook, NativeScreen, Phone, PhoneFrame, type ScreenId, shadesOf, shownAddress, shownName } from "@/app/_components/native-screen";
import { Glyph } from "@/components/glyph";
import { EtherFabric } from "@/components/react-bits/ether-fabric";
import { WhenNear } from "@/components/react-bits/when-near";
import { cn } from "@/lib/utils";

/** The ground a picture stands on, with a little of the hostel's own colour in it. */
export function Ground({ children, className, look }: { children: ReactNode; className?: string; look: NativeLook }) {
  return (
    <div className={cn("arrive scroll-rise relative isolate overflow-clip rounded-3xl bg-muted/60", className)}>
      <div aria-hidden className="absolute inset-0 -z-10 opacity-15 transition-[background] duration-500 dark:opacity-30" style={{ background: `radial-gradient(70% 60% at 50% 0%, ${shadesOf(look).accent}, transparent)` }} />
      {children}
    </div>
  );
}

/** Silk in the hostel's own colour, never lighter than white words can be read on. The card under it is `isolate`, on `deep`. */
export function Silk({ look }: { look: NativeLook }) {
  const { accent, deep } = shadesOf(look);

  return (
    <WhenNear className="absolute inset-0 -z-10">
      <EtherFabric colors={[mix(deep, "#000000", 0.7), mix(deep, "#000000", 0.35), deep, accent]} grain={0.3} sheen={0.4} />
    </WhenNear>
  );
}

export function SectionTitle({ children, id, note }: { children: ReactNode; id: string; note?: string }) {
  return (
    <div className="arrive max-w-2xl">
      <h2 className="font-heading text-2xl font-bold tracking-tight text-balance sm:text-3xl" id={id}>
        {children}
      </h2>
      {note ? <p className="mt-2 text-base text-muted-foreground">{note}</p> : null}
    </div>
  );
}

function Paper({ className, ...screen }: Omit<Parameters<typeof NativeScreen>[0], "className"> & { className?: string }) {
  return <NativeScreen {...screen} className={cn("rounded-md bg-white shadow-xl ring-1 ring-black/10", className)} />;
}

/** What reaches a resident once their rent is in: the receipt, the mail it comes with, and the app. */
export function AfterPaying({ look }: { look: NativeLook }) {
  return (
    <section aria-labelledby="paid">
      <SectionTitle id="paid" note="The receipt, the mail and the app all say who got the money.">
        When a resident pays {shownName(look)}
      </SectionTitle>
      <div className="mt-7 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Ground className="p-5 sm:p-8" look={look}>
          <h3 className="font-semibold">The receipt</h3>
          <Paper alt="A rent receipt, as a PDF" className="arrive-up mx-auto mt-5 w-full max-w-[600px]" id="receipt" look={look} sizes="(min-width: 1024px) 600px, 88vw" />
        </Ground>
        {/* As tall as the receipt beside it, and the mail runs off the bottom. */}
        <Ground className="flex flex-col p-5 pb-0 [--after:0.14s] sm:p-8 sm:pb-0" look={look}>
          <h3 className="font-semibold">The mail</h3>
          <div className="mt-5 max-h-80 min-h-0 flex-1 basis-80 lg:max-h-none lg:basis-0">
            <NativeScreen alt="The mail a resident gets when their rent is in" className="arrive-up mx-auto w-full max-w-[480px] rounded-t-xl [--far:45%] shadow-xl ring-1 ring-black/10" id="mail" look={look} sizes="480px" />
          </div>
        </Ground>
        <Ground className="p-5 pb-0 sm:p-8 sm:pb-0 lg:col-span-2" look={look}>
          <h3 className="font-semibold">In the app</h3>
          <div className="mt-5 flex max-h-72 justify-center gap-[6%] sm:max-h-80">
            <Phone alt="The resident's home in the app" className="arrive-up mt-8 w-[42%] max-w-60 [--far:55%] [--i:1] max-sm:hidden" id="resident-phone" look={look} sizes="240px" />
            <Phone alt="The paid bill in the app" className="arrive-up w-[42%] max-w-60 [--far:55%]" id="bill" look={look} sizes="240px" />
            <Phone alt="The notification in the app" className="arrive-up mt-8 w-[42%] max-w-60 [--far:55%] [--i:2]" id="notices" look={look} sizes="240px" />
          </div>
        </Ground>
      </div>
    </section>
  );
}

const PAPERS: { alt: string; body: string; id: ScreenId; title: string }[] = [
  { alt: "A resident's statement, as a PDF", body: "Every bill and payment of one resident.", id: "statement", title: "Resident's statement" },
  { alt: "The hostel's monthly report, as a PDF", body: "What came in, what went out and who still owes.", id: "report", title: "Monthly report" },
  { alt: "A rent receipt, as a PDF", body: "Made by itself when the money is in.", id: "receipt", title: "Receipt" },
];

/** The hostel's papers in a fan. The chosen one comes to the front. */
export function Papers({ look }: { look: NativeLook }) {
  const [front, setFront] = useState(1);

  return (
    <section aria-labelledby="papers">
      <Ground className="grid items-center gap-8 p-5 sm:p-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-14 lg:p-14" look={look}>
        <div>
          <SectionTitle id="papers" note="Each one is a PDF, ready to send or print.">
            Reports and statements in your name
          </SectionTitle>
          <div className="mt-7 grid gap-2" role="radiogroup" aria-labelledby="papers">
            {PAPERS.map((paper, at) => (
              <label className="flex cursor-pointer gap-3 rounded-2xl border border-transparent p-3.5 transition-colors hover:bg-background/60 has-[:checked]:border-border has-[:checked]:bg-background has-[:checked]:shadow-sm has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50" key={paper.id}>
                <input checked={front === at} className="sr-only" name="paper" onChange={() => setFront(at)} type="radio" />
                <Glyph className={cn("mt-0.5 size-5 shrink-0", front === at ? "text-primary" : "text-muted-foreground")} name="document-text" />
                <span className="grid gap-0.5">
                  <span className="font-semibold">{paper.title}</span>
                  <span className="text-[13.5px] leading-5 text-muted-foreground">{paper.body}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="relative mx-auto aspect-[10/9] w-full max-w-[640px]">
          {PAPERS.map((paper, at) => {
            // 0 is in front, then one to the right and one to the left behind it.
            const place = (at - front + PAPERS.length) % PAPERS.length;

            return (
              <button
                aria-label={`Show the ${paper.title.toLowerCase()}`}
                className={cn(
                  "arrive-fan absolute top-1/2 left-1/2 w-[60%] text-left transition-transform duration-500 ease-out motion-reduce:transition-none",
                  place === 0 ? "z-20 -translate-x-1/2 -translate-y-1/2" : "z-10 cursor-pointer",
                  place === 1 && "-translate-x-[14%] -translate-y-1/2 rotate-6 scale-[.86]",
                  place === 2 && "-translate-x-[86%] -translate-y-1/2 -rotate-6 scale-[.86]",
                )}
                key={paper.id}
                onClick={() => setFront(at)}
                tabIndex={-1}
                type="button"
              >
                <Paper alt={paper.alt} id={paper.id} look={look} sizes="(min-width: 1024px) 384px, 55vw" />
              </button>
            );
          })}
        </div>
      </Ground>
    </section>
  );
}

/** The two ways onto a phone: an app on Google Play, and an iPhone app from the hostel's own address. */
export function PhoneApps({ look }: { look: NativeLook }) {
  const name = shownName(look);

  return (
    <section aria-labelledby="phones">
      <SectionTitle id="phones" note="Your own app on Android and iPhone, with your icon and notifications.">
        {name} on every phone
      </SectionTitle>
      <div className="mt-7 grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Ground className="p-5 sm:p-8" look={look}>
          <h3 className="font-semibold">Android app</h3>
          <PlayListing look={look} />
        </Ground>
        <Ground className="flex flex-col p-5 [--after:0.14s] sm:p-8" look={look}>
          <h3 className="font-semibold">iPhone app</h3>
          <div className="mt-5 flex flex-1 items-center justify-center gap-[5%]">
            <HomeScreen className="arrive-up w-[46%] max-w-60 [--far:22%]" look={look} />
            <Phone alt="The iPhone app, open" className="arrive-up mt-10 w-[46%] max-w-60 [--far:22%] [--i:2]" id="resident-phone" look={look} sizes="240px" />
          </div>
          <p className="mt-6 text-[14px] text-muted-foreground">Full screen, with your icon. Installs in 3 steps, with no App Store:</p>
          <ol className="mt-3 grid gap-2 text-[14px]">
            {[
              { icon: "globe", text: <>Open <b className="font-semibold break-all">{shownAddress(look)}</b> in Safari</> },
              { icon: "share", text: "Tap Share" },
              { icon: "add-circle", text: "Tap Add to Home Screen" },
            ].map((step, at) => (
              <li className="flex items-center gap-2.5" key={step.icon}>
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-background text-[12px] font-semibold tabular-nums ring-1 ring-border">{at + 1}</span>
                <span className="min-w-0">{step.text}</span>
              </li>
            ))}
          </ol>
        </Ground>
      </div>
    </section>
  );
}

/** The hostel's page on Google Play, as a design: no stars, downloads or reviews, because there are none yet. */
function PlayListing({ look }: { look: NativeLook }) {
  const name = shownName(look);
  const pictures: { alt: string; id: ScreenId }[] = [
    { alt: "A resident's home", id: "resident-phone" },
    { alt: "A paid bill", id: "bill" },
    { alt: "The owner's home", id: "admin-phone" },
    { alt: "Notifications", id: "notices" },
  ];

  return (
    <div className="arrive-up mt-5 rounded-2xl bg-white p-4 text-neutral-900 shadow-xl ring-1 ring-black/10 sm:p-6">
      <p className="flex items-center justify-between gap-3 text-[13px] text-neutral-500">
        Google Play
        <Glyph className="size-5" name="search" />
      </p>
      <div className="mt-4 flex items-center gap-4 sm:gap-5">
        <HostelMark className="size-16 shrink-0 rounded-[22%] shadow-md ring-1 ring-black/5 sm:size-20" letter="2.1rem" look={iconOf(look)} />
        <div className="min-w-0">
          <p className="text-lg leading-tight font-semibold break-words sm:text-2xl">{name}</p>
          <p className="mt-1 truncate text-[13.5px] font-medium" style={{ color: shadesOf(look).accent }}>
            {name}
          </p>
        </div>
      </div>
      <p aria-hidden className="mt-5 grid h-10 place-items-center rounded-lg text-[14px] font-semibold text-white transition-colors sm:max-w-56" style={{ background: shadesOf(look).accent }}>
        Install
      </p>
      <div className="mt-5 grid grid-cols-3 gap-2.5 sm:grid-cols-4 sm:gap-3">
        {pictures.map((picture, at) => (
          <NativeScreen alt={picture.alt} className={cn("arrive-up rounded-lg ring-1 ring-black/10", ["[--i:1]", "[--i:2]", "[--i:3]", "[--i:4] max-sm:hidden"][at])} id={picture.id} key={picture.id} look={look} sizes="160px" />
        ))}
      </div>
      <p className="mt-5 text-[14.5px] font-semibold">About this app</p>
      <p className="mt-1 text-[13.5px] leading-5 text-neutral-600">Rent, receipts, meals and notices of {name}, in one place. For the people who live and work there.</p>
    </div>
  );
}

/** On a phone the app wears its icon, where they gave one apart from the logo. */
const iconOf = (look: NativeLook): NativeLook => ({ ...look, logo: look.icon || look.logo });

/** An iPhone's Home Screen with the hostel's icon on it. The other icons are left blank: they are nobody's. */
function HomeScreen({ className, look }: { className?: string; look: NativeLook }) {
  const { accent, deep } = shadesOf(look);
  const blank = "aspect-square rounded-[4.4cqw] bg-white/20";

  return (
    <PhoneFrame className={className}>
      <div
        aria-label={`The icon of ${shownName(look)} on an iPhone`}
        className="relative flex aspect-[390/844] flex-col overflow-hidden rounded-[11.4cqw] px-[6cqw] pt-[21cqw] pb-[5cqw] transition-[background] duration-500"
        role="img"
        style={{ background: `radial-gradient(90% 60% at 80% 10%, ${mix(accent, "#ffffff", 0.55)}, transparent), linear-gradient(160deg, ${accent}, ${deep} 60%, #0b0b0c)` }}
      >
        <span className="absolute top-[3.4cqw] left-1/2 h-[7.4cqw] w-[27cqw] -translate-x-1/2 rounded-full bg-black" />
        <div className="grid grid-cols-4 gap-x-[5.4cqw] gap-y-[9cqw]">
          {Array.from({ length: 5 }, (_, at) => (
            <span className={blank} key={at} />
          ))}
          <span className="relative">
            <HostelMark className="aspect-square w-full rounded-[4.4cqw] bg-white shadow-lg ring-1 ring-white/40" letter="9cqw" look={iconOf(look)} />
            <span className="absolute top-full left-1/2 mt-[1.4cqw] w-[24cqw] -translate-x-1/2 truncate text-center text-[3.6cqw] leading-tight font-medium text-white">{shownName(look)}</span>
          </span>
          {Array.from({ length: 6 }, (_, at) => (
            <span className={blank} key={at} />
          ))}
        </div>
        <div className="mt-auto grid grid-cols-4 gap-x-[5.4cqw] rounded-[8cqw] bg-white/20 p-[3.4cqw]">
          {Array.from({ length: 4 }, (_, at) => (
            <span className={blank} key={at} />
          ))}
        </div>
      </div>
    </PhoneFrame>
  );
}
