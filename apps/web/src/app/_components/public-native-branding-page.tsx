"use client";

import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import {
  NATIVE_CYCLE_NAMES,
  NATIVE_INCLUDED,
  NATIVE_NAME_MAX,
  NATIVE_PART_NAMES,
  type NativeAddress,
  type NativeCycle,
  type NativeList,
  type NativePackage,
  nativePackageFile,
  nativePackageNames,
  nativePackagePrice,
  type NativePart,
  nativePartsOf,
} from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";

import { Laptop, type NativeLook, NativeScreen, Phone, SAMPLE_HOSTEL, SAMPLE_LOOK, type ScreenId, shadesOf, shownAddress, shownDomain, shownName } from "@/app/_components/native-screen";
import { AfterPaying, Ground, Papers, PhoneApps, SectionTitle } from "@/app/_components/native-showcase";
import { SeoFaq } from "@/app/_components/public-seo-blocks";
import { PublicShell } from "@/app/_components/shared";
import { Input } from "@/app/_components/shared-ui";
import { Glyph } from "@/components/glyph";
import { CheckCircle2, Download, Globe, ImagePlus, Mail, Smartphone } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { saveBlob } from "@/lib/downloads/downloader";
import { cn } from "@/lib/utils";

type Choice = Pick<NativePackage, "cycle" | "parts">;

const OUR_HOST = new URL(PLATFORM_SITE_URL).host;

const MONTHS: Record<NativeCycle, number> = { annual: 12, halfYearly: 6, monthly: 1 };
const COLOURS = { Blue: SAMPLE_LOOK.color, Maroon: "#7a1f2b", Orange: "#b45309", Teal: "#0b7a82", Violet: "#6d3fd1" };
const TABS: { alt: string; laptop: ScreenId; name: string; phone: ScreenId }[] = [
  { alt: "Residents, their rooms and what they owe", laptop: "admin-people", name: "Owner", phone: "admin-phone" },
  { alt: "Tonight's night check and daily work", laptop: "warden-laptop", name: "Warden", phone: "warden-phone" },
  { alt: "Rent, meals and notices", laptop: "resident-laptop", name: "Resident", phone: "resident-phone" },
  { alt: "The login page", laptop: "login-laptop", name: "Login", phone: "login-phone" },
];

const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;
const every = (cycle: NativeCycle) => (cycle === "monthly" ? "a month" : `for ${NATIVE_CYCLE_NAMES[cycle]}`);

/**
 * A package somebody is putting together, with how it looks and what it costs. `start` and
 * `logo` are a hostel's own, in its portal.
 */
export function useNativePackage(list: NativeList, start?: NativePackage, logo: string | null = null) {
  const [look, setLook] = useState<NativeLook>(start ? { address: start.address, color: start.color, logo, name: start.name } : SAMPLE_LOOK);
  const [choice, setChoice] = useState<Choice>({ cycle: start?.cycle ?? "monthly", parts: start?.parts ?? [] });
  const address = look.address ?? "own";
  // Mail from their own domain needs that domain, whatever a file says.
  const parts = address === "ours" ? choice.parts.filter((part) => part !== "mail") : choice.parts;

  useEffect(() => () => {
    if (look.logo?.startsWith("blob:")) URL.revokeObjectURL(look.logo);
  }, [look.logo]);

  return {
    choice: { ...choice, parts },
    fill: ({ address, color, cycle, name, parts }: NativePackage) => {
      setLook({ ...look, address, color, name: name || look.name });
      setChoice({ cycle, parts });
    },
    list,
    look,
    pkg: { address, color: look.color, cycle: choice.cycle, name: look.name.trim(), parts } satisfies NativePackage,
    price: nativePackagePrice(list, parts),
    setChoice,
    setLook,
  };
}
export type Built = ReturnType<typeof useNativePackage>;

/** `/native-branding`: a visitor puts a package together and takes it with them as a file (docs/NATIVE_BRANDING.md I4). */
export function PublicNativeBrandingPage({ faq, price }: { faq: Array<{ answer: string; question: string }>; price: NativeList }) {
  const built = useNativePackage(price);
  const save = () => {
    const file = nativePackageFile(built.pkg);
    saveBlob(new Blob([file.text], { type: "application/json" }), file.name);
  };

  return (
    <PublicShell active="native-branding">
      <NativeBrandingBody
        action={
          <Button asChild className="h-9 rounded-full px-4">
            <a href="#package">
              <Download className="size-4" /> Download
            </a>
          </Button>
        }
        built={built}
      >
        <PackageCard built={built} id="package" title="Download your package">
          <Button className="h-11 px-6" onClick={save} type="button">
            <Download className="size-4" /> Download package file
          </Button>
          {built.look.logo ? <p className="mt-3 text-[13.5px] text-muted-foreground">Your logo is not in the file. Add it in your portal.</p> : null}
          <ol className="mt-7 grid gap-4">
            {[
              <>
                <Link className="font-semibold text-primary underline-offset-4 hover:underline" href="/register-hostel">
                  Register your hostel
                </Link>
                . Already here?{" "}
                <Link className="font-semibold text-primary underline-offset-4 hover:underline" href="/hostel-admin/native-branding">
                  Open it in your portal
                </Link>
              </>,
              "In your portal, open Settings, then Native Branding",
              "Upload this file and send it to us. We call you and guide you",
            ].map((step, index) => (
              <li className="flex gap-3" key={index}>
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-[12.5px] font-semibold">{index + 1}</span>
                <span className="min-w-0 pt-px leading-6">{step}</span>
              </li>
            ))}
          </ol>
        </PackageCard>
      </NativeBrandingBody>
      <div className="px-4 pb-20 sm:px-6">
        <SeoFaq entries={faq} title="Questions about Native Branding" />
        <p className="mt-10 text-center text-[14.5px]">
          <Link className="font-semibold text-primary hover:underline" href="/hostel-management-software">
            See what the software does
          </Link>
        </p>
      </div>
    </PublicShell>
  );
}

/**
 * Our real screens in the hostel's name, and the package they put together: the public page,
 * and the one inside the portal (`native-package-page.tsx`). `action` is the button beside
 * the price, `children` where the package goes from here, and `top` a line under the name.
 */
export function NativeBrandingBody({ action, built, children, portal = false, top }: { action: ReactNode; built: Built; children: ReactNode; portal?: boolean; top?: ReactNode }) {
  const { choice, look, setLook } = built;

  return (
    <div className="mx-auto grid max-w-7xl gap-20 px-4 py-10 sm:px-6 sm:py-14 lg:gap-28">
      <section className="grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div>
          <p className="mb-3 flex items-center gap-1.5 text-[14.5px] font-semibold">
            <Glyph className="size-5 text-crown" name="crown" variant="solid" />
            Native Branding
          </p>
          <h1 className="font-heading text-4xl font-bold tracking-tight text-balance xl:text-5xl">Your hostel, under its own name</h1>
          <p className="mt-4 max-w-md text-base leading-7 text-muted-foreground">The portal, the app and the mail wear your name, logo and colour. Take only what you need.</p>
          <LookFields look={look} portal={portal} set={setLook} />
          <div className="mt-6 flex flex-wrap items-start gap-2">
            <Button asChild className="h-11 px-5">
              <a href="#build">Build your package</a>
            </Button>
            {top}
          </div>
        </div>
        <div className="relative isolate px-[3%] pb-[9%]">
          <div aria-hidden className="absolute -inset-x-[6%] -inset-y-[14%] -z-10 opacity-25 transition-[background] duration-500 dark:opacity-40" style={{ background: `radial-gradient(closest-side, ${shadesOf(look).accent}, transparent)` }} />
          <Laptop alt={`${shownName(look)}: the owner's portal on a laptop`} eager id="admin-laptop" look={look} sizes="(min-width: 1024px) 700px, 92vw" />
          <Phone alt={`${shownName(look)}: the resident's app on a phone`} className="absolute right-0 bottom-0 w-[24%]" eager id="resident-phone" look={look} sizes="(min-width: 1024px) 180px, 24vw" />
        </div>
      </section>

      <Tabs aria-labelledby="screens" className="gap-6" defaultValue="Owner">
        <div className="grid justify-items-center gap-5 text-center">
          <h2 className="font-heading text-2xl font-bold tracking-tight text-balance sm:text-3xl" id="screens">
            Every screen says {shownName(look)}
          </h2>
          <TabsList className="group-data-horizontal/tabs:h-11">
            {TABS.map((tab) => (
              <TabsTrigger className="px-3.5 sm:px-5" key={tab.name} value={tab.name}>
                {tab.name}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {TABS.map((tab) => (
          <TabsContent className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300" key={tab.name} value={tab.name}>
            <Ground className="grid items-center gap-8 p-5 sm:p-10 md:grid-cols-[minmax(0,1fr)_24%] lg:p-14" look={look}>
              <figure className="grid gap-4">
                <Laptop alt={`${tab.name}, on a laptop: ${tab.alt}`} className="mx-[4%]" id={tab.laptop} look={look} sizes="(min-width: 1280px) 780px, 88vw" />
                <figcaption>
                  <AddressLine>{shownAddress(look)}</AddressLine>
                </figcaption>
              </figure>
              <Phone alt={`${tab.name}, in the app: ${tab.alt}`} className="mx-auto w-3/5 max-w-64 md:w-full" id={tab.phone} look={look} sizes="256px" />
            </Ground>
          </TabsContent>
        ))}
      </Tabs>

      <AfterPaying look={look} />
      <Papers look={look} />
      <PhoneApps look={look} />
      <Builder action={action} built={built} />
      {children}
      <GoodToKnow address={look.address} parts={choice.parts} />
    </div>
  );
}

/** The address the pictures open at. */
function AddressLine({ children }: { children: string }) {
  return (
    <span className="mx-auto flex w-fit max-w-full items-center gap-1.5 rounded-full bg-background px-3.5 py-1.5 text-[13.5px] ring-1 ring-border">
      <Globe className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** In the portal the logo is the hostel's own, from its settings. */
function LookFields({ look, portal, set }: { look: NativeLook; portal: boolean; set: (look: NativeLook) => void }) {
  return (
    <div className="mt-7 grid max-w-md gap-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <Input label={portal ? "The name people see" : "Try it with your hostel"} name="preview-name" onChange={(event) => set({ ...look, name: event.target.value.slice(0, NATIVE_NAME_MAX) })} placeholder={SAMPLE_HOSTEL} value={look.name} />
        {portal ? null : (
          <label className="flex h-11 cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3.5 text-[13.5px] font-semibold whitespace-nowrap transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
            <ImagePlus className="size-4" />
            {look.logo ? "Change logo" : "Add logo"}
            <input
              accept="image/*"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) set({ ...look, logo: URL.createObjectURL(file) });
              }}
              type="file"
            />
          </label>
        )}
      </div>
      <fieldset className="flex items-center gap-2.5">
        <legend className="sr-only">Your colour</legend>
        {Object.entries(COLOURS).map(([name, color]) => (
          <label className="grid size-9 cursor-pointer place-items-center rounded-full ring-offset-2 ring-offset-background transition-transform active:scale-95 has-[:checked]:ring-2 has-[:checked]:ring-foreground has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring" key={name} style={{ background: color }}>
            <input aria-label={name} checked={look.color === color} className="sr-only" name="preview-color" onChange={() => set({ ...look, color })} type="radio" />
          </label>
        ))}
        <label className="ml-1 flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border pr-3.5 pl-1.5 text-[13px] font-medium transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
          <input className="size-6 cursor-pointer rounded-full border-0 bg-transparent p-0" onChange={(event) => set({ ...look, color: event.target.value.toLowerCase() })} type="color" value={look.color} />
          Yours
        </label>
      </fieldset>
    </div>
  );
}

function Builder({ action, built: { choice, list, look, price, setChoice: set, setLook } }: { action: ReactNode; built: Built }) {
  const has = (part: NativePart) => choice.parts.includes(part);
  const put = (part: NativePart, on: boolean) => set({ ...choice, parts: nativePartsOf(on ? [...choice.parts, part] : choice.parts.filter((other) => other !== part)) });
  const more = (part: NativePart) => `+ ${rupees(list.parts[part][choice.cycle])}`;
  const from = `billing@${shownDomain(look)}`;
  const own = look.address !== "ours";
  // Both addresses cost the same. Mail from their own domain needs that domain.
  const move = (address: NativeAddress) => setLook({ ...look, address });

  return (
    <section aria-labelledby="build-title" className="scroll-mt-24" id="build">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionTitle id="build-title">Build your package</SectionTitle>
        <div className="flex gap-2">
          <Button className="h-9 px-3.5" onClick={() => set({ ...choice, parts: [] })} type="button" variant="outline">
            Portal only
          </Button>
          <Button className="h-9 px-3.5" onClick={() => {
              move("own");
              set({ ...choice, parts: nativePartsOf(null) });
            }} type="button" variant="outline">
            Everything
          </Button>
        </div>
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-12">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <Stage from={has("mail") ? from : null} look={look} parts={choice.parts} />
        </div>

        <div className="grid gap-8">
          <Group note="One portal for the owner, wardens, cooks and residents." title="Web portal">
            <Option body={`${shownAddress({ ...look, address: "own" })}, or any name on your domain.`} checked={own} icon={Globe} name="address" onChange={() => move("own")} price="Included" title="Your own domain" />
            <Option body={`${shownAddress({ ...look, address: "ours" })}. You need no domain.`} checked={!own} icon={Globe} name="address" onChange={() => move("ours")} price="Included" title={`A name under ${OUR_HOST}`} />
          </Group>

          <Group note={has("android") && !has("webApp") ? "On an iPhone, people open your portal in the browser." : null} title="On the phone">
            <Option body="Your own app on Google Play, with your name and icon on every notification." checked={has("android")} icon={Smartphone} onChange={(on) => put("android", on)} price={more("android")} title={NATIVE_PART_NAMES.android} />
            <Option body="People add your portal to the Home Screen, and it opens like an app with your icon." checked={has("webApp")} icon={Smartphone} onChange={(on) => put("webApp", on)} price={more("webApp")} title={NATIVE_PART_NAMES.webApp} />
          </Group>

          <Group title="Mail">
            <Option body={`It says ${shownName(look)} and comes from our address. Replies go to you.`} checked={!has("mail")} icon={Mail} name="mail" onChange={() => put("mail", false)} price="Included" title="Sent by us" />
            <Option body={own ? `It says ${shownName(look)} and comes from ${from}. Replies go to you.` : "For this, the portal must be on your own domain."} checked={has("mail")} disabled={!own} icon={Mail} name="mail" onChange={() => put("mail", true)} price={more("mail")} title="From your own domain" />
          </Group>

          <Group title="Server and data">
            <ul className="grid gap-x-6 gap-y-4 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2">
              {NATIVE_INCLUDED.map((one) => (
                <li className="flex gap-3" key={one.name}>
                  <Glyph className="mt-0.5 size-5 shrink-0 text-primary" name={one.icon} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-semibold">{one.name}</span>
                      <span className="text-[14px] font-medium">Free</span>
                    </span>
                    <span className="text-[13.5px] leading-5 text-muted-foreground">{one.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Group>

          <Group note={`On top of your ${PLATFORM_NAME} plan. All your branches are included.`} title="Pay for">
            <div className="grid gap-2 sm:grid-cols-3">
              {(["monthly", "halfYearly", "annual"] as const).map((cycle) => {
                const saved = price.monthly * MONTHS[cycle] - price[cycle];

                return (
                  <label className={cn(CARD, "flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3 sm:flex-col sm:justify-start sm:gap-y-0.5")} key={cycle}>
                    <input checked={choice.cycle === cycle} className="sr-only" name="cycle" onChange={() => set({ ...choice, cycle })} type="radio" />
                    <span className="text-[13.5px] font-medium">{NATIVE_CYCLE_NAMES[cycle]}</span>
                    {saved > 0 ? <span className="text-[12.5px] text-muted-foreground tabular-nums max-sm:ml-auto sm:order-last">Save {rupees(saved)}</span> : null}
                    <span className="font-semibold tabular-nums">{rupees(price[cycle])}</span>
                  </label>
                );
              })}
            </div>
          </Group>
        </div>
      </div>

      <div className="sticky bottom-3 z-10 mx-auto mt-8 flex w-fit max-w-full items-center gap-4 rounded-full border border-border bg-card p-1 pl-4 shadow-lg">
        <p aria-live="polite" className="flex min-w-0 flex-wrap items-baseline gap-x-3 leading-tight tabular-nums">
          <span className="text-[14.5px] font-bold">
            {rupees(price[choice.cycle])} <span className="text-[12.5px] font-medium text-muted-foreground">{every(choice.cycle)}</span>
          </span>
          <span className="text-[12px] text-muted-foreground">Setup {rupees(price.setup)}, once</span>
        </p>
        {action}
      </div>
    </section>
  );
}

/** The package as it grows: the portal is always there, the rest comes in when it is chosen. */
function Stage({ from, look, parts }: { from: string | null; look: NativeLook; parts: NativePart[] }) {
  const has = (part: NativePart) => parts.includes(part);
  const shown = (on: boolean) => cn("absolute transition-[opacity,transform] duration-300 motion-reduce:transition-none", on ? "opacity-100" : "pointer-events-none invisible translate-y-6 opacity-0");
  const phones = has("webApp") || has("android");

  return (
    <Ground className="p-5 sm:p-8" look={look}>
      <AddressLine>{shownAddress(look)}</AddressLine>
      <div className="relative mt-5 aspect-[10/9]">
        <Laptop
          alt="The owner's portal"
          className={cn("absolute inset-x-[5%] top-0 transition-transform duration-300 motion-reduce:transition-none", !phones && !from && "translate-y-[24%]")}
          id="admin-laptop"
          look={look}
          sizes="(min-width: 1024px) 560px, 84vw"
        />
        <NativeScreen alt="A receipt from your own domain" className={cn(shown(Boolean(from)), "bottom-0 left-0 w-[46%] rounded-xl shadow-xl ring-1 ring-black/10")} id="mail" look={look} sizes="300px" />
        <Phone alt="The portal on an iPhone's Home Screen" className={cn(shown(has("webApp")), "bottom-0 w-[23%]", has("android") ? "right-[25%]" : "right-0")} id="resident-phone" look={look} sizes="160px" />
        <Phone alt="The Android app" className={cn(shown(has("android")), "right-0 bottom-0 w-[23%]")} id="admin-phone" look={look} sizes="160px" />
      </div>
      <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-1.5 text-[13.5px] font-medium">
        {nativePackageNames(parts).map((name) => (
          <li className="flex items-center gap-1.5" key={name}>
            <CheckCircle2 className="size-4 text-primary" />
            {name}
          </li>
        ))}
      </ul>
    </Ground>
  );
}

const CARD =
  "relative cursor-pointer rounded-2xl border border-border bg-card transition-[border-color,box-shadow,background-color] hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50";

function Group({ children, note, title }: { children: ReactNode; note?: string | null; title: string }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-3 text-[17px] font-semibold">{title}</legend>
      {children}
      {note ? <p className="text-[13.5px] text-muted-foreground">{note}</p> : null}
    </fieldset>
  );
}

/** One thing to choose: a checkbox, or a radio when it has a `name`. */
function Option({ body, checked, disabled, icon: Icon, name, onChange, price, title }: { body: string; checked: boolean; disabled?: boolean; icon: typeof Globe; name?: string; onChange: (on: boolean) => void; price: string; title: string }) {
  return (
    <label className={cn(CARD, "flex gap-3.5 p-4", disabled && "cursor-not-allowed border-dashed bg-transparent hover:bg-transparent")}>
      <input checked={checked} className="sr-only" disabled={disabled} name={name} onChange={(event) => onChange(event.target.checked)} type={name ? "radio" : "checkbox"} />
      <Icon className={cn("mt-0.5 size-5 shrink-0", checked ? "text-primary" : "text-muted-foreground")} />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className={cn("font-semibold", disabled && "text-muted-foreground")}>{title}</span>
          <span className={cn("text-[14px] font-medium tabular-nums", disabled && "text-muted-foreground")}>{price}</span>
        </span>
        <span className="text-[13.5px] leading-5 break-words text-muted-foreground">{body}</span>
      </span>
    </label>
  );
}

/** The package as it stands, beside where it goes from here. */
export function PackageCard({ built: { choice, look, price }, children, id, title }: { built: Built; children: ReactNode; id: string; title: string }) {
  return (
    <section aria-labelledby={`${id}-title`} className="grid scroll-mt-24 overflow-hidden rounded-3xl border border-border bg-card md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" id={id}>
      <div className="bg-muted/60 p-6 sm:p-10">
        <p className="font-heading text-xl font-bold tracking-tight">{shownName(look)}</p>
        <ul className="mt-5 grid gap-2.5 text-[14.5px]">
          {nativePackageNames(choice.parts).map((name) => (
            <li className="flex items-center gap-2" key={name}>
              <CheckCircle2 className="size-4 shrink-0 text-primary" />
              {name}
            </li>
          ))}
          <li className="flex items-center gap-2 text-muted-foreground">
            <Globe className="size-4 shrink-0" />
            <span className="min-w-0 break-words">{shownAddress(look)}</span>
          </li>
        </ul>
        <p className="mt-6 text-xl font-bold tabular-nums">
          {rupees(price[choice.cycle])} <span className="text-[14px] font-medium text-muted-foreground">{every(choice.cycle)}</span>
        </p>
        <p className="mt-0.5 text-[13.5px] text-muted-foreground tabular-nums">Setup {rupees(price.setup)}, once</p>
        <Button asChild className="mt-5 h-9 px-3.5" variant="outline">
          <a href="#build">Change</a>
        </Button>
      </div>
      <div className="p-6 sm:p-10">
        <h2 className="mb-6 font-heading text-2xl font-bold tracking-tight" id={`${id}-title`}>
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

function GoodToKnow({ address, parts }: { address?: NativeAddress; parts: NativePart[] }) {
  const android = parts.includes("android"), app = android || parts.includes("webApp"), mail = parts.includes("mail");
  const lists = [
    {
      items: ["A logo and a colour", address === "ours" ? `The name you want before .${OUR_HOST}` : mail ? "A domain name, with a few records we send you" : "A domain name, with one record we send you", android && "A Google Play account in your hostel's name. Google charges for it once."],
      title: "You give",
    },
    { items: ["The software. You rent it.", app && "\"Powered by Softmato\" when the app opens", `The ${PLATFORM_NAME} name under the login form and at the end of documents`], title: "Stays ours" },
    { items: [`${PLATFORM_NAME}'s name and look come back after 3 days`, "Your residents, rooms, bills and logins stay as they are"], title: "If you stop paying" },
  ];

  return (
    <section aria-labelledby="live" className="grid gap-10 md:grid-cols-2 lg:gap-16">
      <div>
        <SectionTitle id="live">How it goes live</SectionTitle>
        <ol className="mt-6 grid gap-5 border-l border-border pl-6">
          {[
            ["We call you", "And agree the package."],
            ["You sign and pay half of the setup", "Both in your portal."],
            ["We put it together", app ? "Your address, your app and your look." : "Your address and your look."],
            ["You try it", "With your own people first."],
            ["You pay the rest and your first period", "It goes live, and the period starts that day."],
          ].map(([title, body]) => (
            <li key={title}>
              <p className="font-semibold">{title}</p>
              <p className="text-[14.5px] text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
      </div>
      <div className="grid content-start gap-7">
        {lists.map((entry) => (
          <div key={entry.title}>
            <h3 className="font-semibold">{entry.title}</h3>
            <ul className="mt-1.5 grid gap-1 text-[14.5px] text-muted-foreground">
              {entry.items.filter((item) => typeof item === "string").map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
