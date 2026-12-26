"use client";

import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import { mix } from "@hostel/shared/brand/themes";
import {
  NATIVE_CYCLE_NAMES,
  NATIVE_INCLUDED,
  isNativeHost,
  isOurNativeAddress,
  NATIVE_NAME_MAX,
  NATIVE_PART_NAMES,
  NATIVE_PAY_DAYS,
  NATIVE_TEST_DAYS,
  type NativeAddress,
  type NativeCycle,
  type NativeList,
  type NativePackage,
  NATIVE_PICTURE_DAYS,
  type NativeFile,
  nativePackageFile,
  nativePackageNames,
  nativePackagePrice,
  type NativePart,
  nativePartsOf,
  type NativePictures,
  type NativePrice,
  nativeShortName,
} from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { type ReactNode, useDeferredValue } from "react";

import { HostelMark, Laptop, type NativeLook, NativeScreen, Phone, SAMPLE_HOSTEL, SAMPLE_LOOK, type ScreenId, shadesOf, shownAddress, shownDomain, shownName } from "@/app/_components/native-screen";
import { AddressField, AppIdField } from "@/app/_components/native-name-field";
import { dropPicture, FinalLook, type KeptPicture, PictureField } from "@/app/_components/native-picture-field";
import { Arrivals } from "@/app/_components/home-motion";
import { AfterPaying, Ground, Papers, PhoneApps, SectionTitle, Silk } from "@/app/_components/native-showcase";
import { SeoFaq } from "@/app/_components/public-seo-blocks";
import { PublicShell } from "@/app/_components/shared";
import { Input } from "@/app/_components/shared-ui";
import { Glyph } from "@/components/glyph";
import { CheckCircle2, Download, Globe, Mail, Smartphone } from "@/components/icons";
import { FrostGradient } from "@/components/react-bits/frost-gradient";
import { WhenNear } from "@/components/react-bits/when-near";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { forgetKept, useKept } from "@/hooks/use-kept";
import { saveBlob } from "@/lib/downloads/downloader";
import { cn } from "@/lib/utils";

/** What they typed for their address and app. Until then we suggest one from their name. */
type Names = { app?: string; ours?: string; own?: string };
const namesOf = (pkg?: Pick<NativePackage, "address" | "appId" | "host">): Names => ({
  ...(pkg?.appId ? { app: pkg.appId } : {}),
  ...(pkg?.host ? (pkg.address === "ours" ? { ours: pkg.host.split(".")[0] } : { own: pkg.host }) : {}),
});

type Choice = Pick<NativePackage, "cycle" | "parts">;

const OUR_HOST = new URL(PLATFORM_SITE_URL).host;

const MONTHS: Record<NativeCycle, number> = { annual: 12, halfYearly: 6, monthly: 1 };
const COLOURS = { Green: SAMPLE_LOOK.color, Blue: "#1d5fd6", Maroon: "#7a1f2b", Orange: "#b45309", Violet: "#6d3fd1" };
const TABS: { alt: string; laptop: ScreenId; name: string; phone: ScreenId }[] = [
  { alt: "Residents, their rooms and what they owe", laptop: "admin-people", name: "Owner", phone: "admin-phone" },
  { alt: "Tonight's night check and daily work", laptop: "warden-laptop", name: "Warden", phone: "warden-phone" },
  { alt: "Rent, meals and notices", laptop: "resident-laptop", name: "Resident", phone: "resident-phone" },
  { alt: "The login page", laptop: "login-laptop", name: "Login", phone: "login-phone" },
];

const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;
const every = (cycle: NativeCycle) => (cycle === "monthly" ? "a month" : `for ${NATIVE_CYCLE_NAMES[cycle]}`);

/**
 * A package somebody is putting together, with how it looks and what it costs. `start` is a
 * hostel's own, in its portal, with the logo and icon it has. A refresh keeps it under `kept`: a
 * visitor's for as long as they like, one in a portal until the tab is closed.
 */
export function useNativePackage(list: NativeList, kept: string, start?: NativePackage & NativePictures & { message?: string }) {
  const store = start ? "sessionStorage" : "localStorage";
  const key = `hostelpalika:native-package:${kept}`;
  const had = (id?: string, url?: string) => (id && url ? { id, url } : undefined);
  const [{ choice, look: words, message, names, pictures }, set] = useKept(store, key, {
    choice: { cycle: start?.cycle ?? "monthly", parts: start?.parts ?? [] } as Choice,
    look: (start ? { address: start.address, color: start.color, name: start.name } : SAMPLE_LOOK) as NativeLook,
    message: start?.message ?? "",
    names: namesOf(start),
    pictures: { icon: had(start?.iconAssetId, start?.iconUrl), logo: had(start?.logoAssetId, start?.logoUrl) } as { icon?: KeptPicture; logo?: KeptPicture },
  });
  const typed = words.address === "ours" ? (names.ours ?? words.name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40)) : (names.own ?? "");
  const host = words.address === "ours" ? typed && `${typed}.${OUR_HOST}` : isNativeHost(typed) && !isOurNativeAddress(typed) ? typed : "";
  const look: NativeLook = { ...words, host, icon: pictures.icon?.url ?? null, logo: pictures.logo?.url ?? start?.logoUrl ?? null };
  const address = look.address ?? "own";
  // Mail from their own domain needs that domain, whatever a file says.
  const parts = address === "ours" ? choice.parts.filter((part) => part !== "mail") : choice.parts;
  const appId = names.app ?? nativeShortName(words.name);

  return {
    /** Of the Android app, after our own part. */
    appId,
    choice: { ...choice, parts },
    /** A package's file. The pictures it brings take the place of the ones here. */
    fill: ({ address, appId, color, cycle, host, icon, logo, name, parts }: NativeFile) => {
      if (icon) dropPicture(pictures.icon);
      if (logo) dropPicture(pictures.logo);
      set((now) => ({
        ...now,
        choice: { cycle, parts },
        look: { ...now.look, address, color, name: name || now.look.name },
        names: { ...now.names, ...namesOf({ address, appId, host }) },
        pictures: { icon: icon ?? now.pictures.icon, logo: logo ?? now.pictures.logo },
      }));
    },
    /** It is sent: a refresh starts from what we have. */
    forget: () => forgetKept(store, key),
    list,
    look,
    message,
    names,
    ourHost: OUR_HOST,
    /** What is sent beside the package. */
    pictureIds: { iconAssetId: pictures.icon?.id, logoAssetId: pictures.logo?.id },
    pictures,
    pkg: { address, ...(parts.includes("android") && appId ? { appId } : {}), color: look.color, cycle: choice.cycle, ...(host ? { host } : {}), name: look.name.trim(), parts } satisfies NativePackage,
    price: nativePackagePrice(list, parts, address),
    setChoice: (choice: Choice) => set((now) => ({ ...now, choice })),
    setLook: (part: Partial<NativeLook>) => set((now) => ({ ...now, look: { ...now.look, ...part } })),
    setNames: (part: Names) => set((now) => ({ ...now, names: { ...now.names, ...part } })),
    setMessage: (message: string) => set((now) => ({ ...now, message })),
    /** The one it takes the place of is deleted, so nobody leaves a pile of them with us. */
    setPicture: (which: "icon" | "logo", picture: KeptPicture | null) => {
      dropPicture(pictures[which]);
      set((now) => ({ ...now, pictures: { ...now.pictures, [which]: picture ?? undefined } }));
    },
  };
}
export type Built = ReturnType<typeof useNativePackage>;

/** `/native-branding`: a visitor puts a package together and takes it with them as a file (docs/NATIVE_BRANDING.md I4). */
export function PublicNativeBrandingPage({ faq, price }: { faq: Array<{ answer: string; question: string }>; price: NativeList }) {
  const built = useNativePackage(price, "mine");
  const save = () => {
    const file = nativePackageFile({ ...built.pkg, ...built.pictures });
    saveBlob(new Blob([file.text], { type: "application/json" }), file.name);
  };

  return (
    <PublicShell active="native-branding">
      <div className="arrivals">
        <Arrivals />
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
            {built.pictures.icon || built.pictures.logo ? <p className="mt-3 text-[13.5px]">Send it to us within {NATIVE_PICTURE_DAYS} days. After that you add your logo and icon again.</p> : null}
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
                "Upload this file and send it to us. We contact you and guide you",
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
  // The field takes a letter at once, and the pictures follow it.
  const look = useDeferredValue(built.look);
  const { choice, setLook } = built;

  return (
    <div className="mx-auto grid max-w-7xl gap-20 px-4 py-10 sm:px-6 sm:py-14 lg:gap-28">
      <section className="grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
        <div className="arrive-hero [--from:0_28px]">
          <p className="mb-3 flex items-center gap-1.5 text-[14.5px] font-semibold">
            <Glyph className="size-5 text-crown" name="crown" variant="solid" />
            Native Branding
          </p>
          <h1 className="font-heading text-4xl font-bold tracking-tight text-balance xl:text-5xl">Your hostel, under its own name</h1>
          <p className="mt-4 max-w-md text-base leading-7 text-muted-foreground">The portal, the app and the mail wear your name, logo and colour. Take only what you need.</p>
          <LookFields look={built.look} portal={portal} set={setLook} setPicture={built.setPicture} />
          <div className="mt-6 flex flex-wrap items-start gap-2">
            <Button asChild className="h-11 px-5">
              <a href="#build">Build your package</a>
            </Button>
            {top}
          </div>
        </div>
        <div className="relative isolate px-[3%] pb-[9%]">
          <div aria-hidden className="absolute -inset-x-[6%] -inset-y-[14%] -z-10 opacity-25 transition-[background] duration-500 dark:opacity-40" style={{ background: `radial-gradient(closest-side, ${shadesOf(look).accent}, transparent)` }} />
          <Laptop alt={`${shownName(look)}: the owner's portal on a laptop`} className="arrive-hero [--from:0_16%] [--size:0.9]" eager id="admin-laptop" look={look} sizes="(min-width: 1024px) 700px, 92vw" />
          <Phone alt={`${shownName(look)}: the resident's app on a phone`} className="arrive-hero absolute right-0 bottom-0 w-[24%] [--from:60%_24%]" eager id="resident-phone" look={look} sizes="(min-width: 1024px) 180px, 24vw" />
        </div>
      </section>

      <Tabs aria-labelledby="screens" className="arrive gap-6" defaultValue="Owner">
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
                <Laptop alt={`${tab.name}, on a laptop: ${tab.alt}`} className="arrive-lid mx-[4%]" id={tab.laptop} look={look} sizes="(min-width: 1280px) 780px, 88vw" />
                <figcaption className="flex flex-wrap justify-center gap-2">
                  <AddressLine>{shownAddress({ ...look, address: "own" })}</AddressLine>
                  <AddressLine>{shownAddress({ ...look, address: "ours" })}</AddressLine>
                </figcaption>
              </figure>
              <Phone alt={`${tab.name}, in the app: ${tab.alt}`} className="arrive-side mx-auto w-3/5 max-w-64 md:w-full" id={tab.phone} look={look} sizes="256px" />
            </Ground>
          </TabsContent>
        ))}
      </Tabs>

      <AfterPaying look={look} />
      <Papers look={look} />
      <PhoneApps look={look} />
      <Builder action={action} built={built} look={look} />
      {children}
      <GoodToKnow look={look} parts={choice.parts} />
    </div>
  );
}

/** The address the pictures open at. */
function AddressLine({ children }: { children: string }) {
  return (
    <span className="flex w-fit max-w-full items-center gap-1.5 rounded-full bg-background px-3.5 py-1.5 text-[13.5px] ring-1 ring-border">
      <Globe className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{children}</span>
    </span>
  );
}

function LookFields({ look, portal, set, setPicture }: { look: NativeLook; portal: boolean; set: Built["setLook"]; setPicture: Built["setPicture"] }) {
  return (
    <div className="mt-7 grid max-w-md gap-4">
      <Input label={portal ? "The name people see" : "Try it with your hostel"} name="preview-name" onChange={(event) => set({ name: event.target.value.slice(0, NATIVE_NAME_MAX) })} placeholder={SAMPLE_HOSTEL} value={look.name} />
      <fieldset className="flex items-center gap-2.5">
        <legend className="sr-only">Your colour</legend>
        {Object.entries(COLOURS).map(([name, color]) => (
          <label className="grid size-9 cursor-pointer place-items-center rounded-full ring-offset-2 ring-offset-background transition-transform active:scale-95 has-[:checked]:ring-2 has-[:checked]:ring-foreground has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring" key={name} style={{ background: color }}>
            <input aria-label={name} checked={look.color === color} className="sr-only" name="preview-color" onChange={() => set({ color })} type="radio" />
          </label>
        ))}
        <label className="ml-1 flex h-9 cursor-pointer items-center gap-2 rounded-full border border-border pr-3.5 pl-1.5 text-[13px] font-medium transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
          <input className="size-6 cursor-pointer rounded-full border-0 bg-transparent p-0" onChange={(event) => set({ color: event.target.value.toLowerCase() })} type="color" value={look.color} />
          Yours
        </label>
      </fieldset>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        <PictureField label="Logo" onPick={(picture) => setPicture("logo", picture)} url={look.logo} />
        <PictureField label="App icon" onPick={(picture) => setPicture("icon", picture)} url={look.icon ?? null} />
      </div>
      {portal ? <FinalLook /> : null}
    </div>
  );
}

function Builder({ action, built, look }: { action: ReactNode; built: Built; look: NativeLook }) {
  const { choice, list, price, setChoice: set, setLook } = built;
  const has = (part: NativePart) => choice.parts.includes(part);
  const put = (part: NativePart, on: boolean) => set({ ...choice, parts: nativePartsOf(on ? [...choice.parts, part] : choice.parts.filter((other) => other !== part)) });
  const portal = nativePackagePrice(list, []);
  const theirs = `billing@${shownDomain(look)}`;
  const from = has("mail") ? theirs : `billing@${OUR_HOST}`;
  const own = look.address !== "ours";
  // Mail from their own domain needs that domain.
  const move = (address: NativeAddress) => setLook({ address });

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
          <Stage from={from} look={look} parts={choice.parts} />
        </div>

        <div className="grid gap-8">
          <Group aside={<Cost cycle={choice.cycle} price={portal} />} note="One portal for the owner, wardens, cooks and residents." title="Web portal">
            <Option cycle={choice.cycle} body={`${shownAddress({ ...look, address: "own" })}, or any name on your domain.`} checked={own} icon={Globe} name="address" onChange={() => move("own")} title="Your own domain" />
            <Option cycle={choice.cycle} body={`${shownAddress({ ...look, address: "ours" })}. You need no domain.`} checked={!own} icon={Globe} name="address" onChange={() => move("ours")} price={list.ours} title={`A name under ${OUR_HOST}`} />
            <AddressField built={built} />
          </Group>

          <Group note={has("android") && !has("webApp") ? "On an iPhone, people open your portal in the browser." : null} title="On the phone">
            <Option cycle={choice.cycle} body="Your own app on Google Play, with your name and icon on every notification." checked={has("android")} icon={Smartphone} onChange={(on) => put("android", on)} price={list.parts.android} title={NATIVE_PART_NAMES.android} />
            {has("android") ? <AppIdField built={built} /> : null}
            <Option cycle={choice.cycle} body="Your icon on their iPhone, full screen, with notifications. It installs from your own address, not the App Store." checked={has("webApp")} icon={Smartphone} onChange={(on) => put("webApp", on)} price={list.parts.webApp} title={NATIVE_PART_NAMES.webApp} />
          </Group>

          <Group title="Mail">
            <Option cycle={choice.cycle} body={`It says ${shownName(look)} and comes from billing@${OUR_HOST}. Replies go to you.`} checked={!has("mail")} icon={Mail} name="mail" onChange={() => put("mail", false)} title="Sent by us" />
            <Option cycle={choice.cycle} body={own ? `It says ${shownName(look)} and comes from ${theirs}. Replies go to you.` : "For this, the portal must be on your own domain."} checked={has("mail")} disabled={!own} icon={Mail} name="mail" onChange={() => put("mail", true)} price={list.parts.mail} title="From your own domain" />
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

          <Group note={`On top of your ${PLATFORM_NAME} plan. All your branches are included.${price.setup ? ` ${SETUP_HALVES}` : ""}`} title="Pay for">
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
          {price.setup ? <span className="text-[12px] text-muted-foreground">+ {rupees(price.setup)} setup, only once</span> : null}
        </p>
        {action}
      </div>
    </section>
  );
}

/** The package as it grows: the portal and its mail are always there, the apps come in when they are chosen. */
function Stage({ from, look, parts }: { from: string; look: NativeLook; parts: NativePart[] }) {
  const has = (part: NativePart) => parts.includes(part);
  const shown = (on: boolean) => cn("absolute transition-[opacity,transform] duration-300 motion-reduce:transition-none", on ? "opacity-100" : "pointer-events-none invisible translate-y-6 opacity-0");
  const phones = has("webApp") || has("android");

  return (
    <Ground className="p-5 sm:p-8" look={look}>
      <div className="flex justify-center">
        <AddressLine>{shownAddress(look)}</AddressLine>
      </div>
      <div className="relative mt-5 aspect-[10/9]">
        <Laptop
          alt="The owner's portal"
          className="arrive-lid absolute inset-x-[5%] top-0"
          id="admin-laptop"
          look={look}
          sizes="(min-width: 1024px) 560px, 84vw"
        />
        <div className={cn("absolute bottom-0 w-[46%] transition-[left] duration-500 motion-reduce:transition-none", phones ? "left-0" : "left-[27%]")}>
          {/* A new sender is a new mail: it comes in again. */}
          <div className="overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-black/10 motion-safe:animate-in motion-safe:duration-500 motion-safe:fade-in motion-safe:slide-in-from-bottom-6 motion-safe:zoom-in-95" key={from}>
            <p className="flex items-center gap-2 border-b border-black/10 px-3 py-2 text-[11.5px] leading-tight text-neutral-900">
              <HostelMark className="size-6 shrink-0 rounded-full" letter="11px" look={look} />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{shownName(look)}</span>
                <span className="block truncate text-neutral-600">{from}</span>
              </span>
            </p>
            <NativeScreen alt="The mail a resident gets when their rent is in" id="mail" look={look} sizes="300px" />
          </div>
        </div>
        <Phone alt="Your iPhone app" className={cn(shown(has("webApp")), "bottom-0 w-[23%]", has("android") ? "right-[25%]" : "right-0")} id="resident-phone" look={look} sizes="160px" />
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

const SETUP_HALVES = "Setup is paid once: half when we start, half after you have tried it. This price starts the day everything is live.";

/** What something costs each time, and to set up. */
function Cost({ cycle, more, price }: { cycle: NativeCycle; more?: boolean; price: NativePrice }) {
  const plus = more ? "+ " : "";

  return (
    <span className="flex flex-wrap items-baseline gap-x-2 text-[14px] font-medium tabular-nums">
      <span>
        {plus}
        {rupees(price[cycle])} <span className="text-[12.5px] font-normal text-muted-foreground">{every(cycle)}</span>
      </span>
      {price.setup ? <span className="text-[12.5px] font-normal text-muted-foreground">+ {rupees(price.setup)} setup</span> : null}
    </span>
  );
}

function Group({ aside, children, note, title }: { aside?: ReactNode; children: ReactNode; note?: string | null; title: string }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-3 flex w-full flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-[17px] font-semibold">{title}</span>
        {aside}
      </legend>
      {children}
      {note ? <p className="text-[13.5px] text-muted-foreground">{note}</p> : null}
    </fieldset>
  );
}

/** One thing to choose: a checkbox, or a radio when it has a `name`. Without a price, it is in every package. */
function Option({ body, checked, cycle, disabled, icon: Icon, name, onChange, price, title }: { body: string; checked: boolean; cycle: NativeCycle; disabled?: boolean; icon: typeof Globe; name?: string; onChange: (on: boolean) => void; price?: NativePrice; title: string }) {
  return (
    <label className={cn(CARD, "flex gap-3.5 p-4", disabled && "cursor-not-allowed border-dashed bg-transparent hover:bg-transparent")}>
      <input checked={checked} className="sr-only" disabled={disabled} name={name} onChange={(event) => onChange(event.target.checked)} type={name ? "radio" : "checkbox"} />
      <Icon className={cn("mt-0.5 size-5 shrink-0", checked ? "text-primary" : "text-muted-foreground")} />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className={cn("font-semibold", disabled && "text-muted-foreground")}>{title}</span>
          {price && (price[cycle] || price.setup) ? <Cost cycle={cycle} more price={price} /> : <span className="text-[14px] font-medium">Included</span>}
        </span>
        <span className="text-[13.5px] leading-5 break-words text-muted-foreground">{body}</span>
      </span>
    </label>
  );
}

/** The package as it stands, beside where it goes from here. */
export function PackageCard({ built: { choice, look: typed, price }, children, id, title }: { built: Built; children: ReactNode; id: string; title: string }) {
  const look = useDeferredValue(typed);
  const { deep } = shadesOf(look);

  return (
    <section aria-labelledby={`${id}-title`} className="scroll-rise relative isolate grid scroll-mt-24 overflow-hidden rounded-3xl md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" id={id} style={{ background: deep }}>
      <Silk look={look} />
      <div className="p-6 text-white sm:p-10">
        <p className="font-heading text-xl font-bold tracking-tight">{shownName(look)}</p>
        <ul className="mt-5 grid gap-2.5 text-[14.5px]">
          {nativePackageNames(choice.parts).map((name) => (
            <li className="flex items-center gap-2" key={name}>
              <CheckCircle2 className="size-4 shrink-0" />
              {name}
            </li>
          ))}
          <li className="flex items-center gap-2">
            <Globe className="size-4 shrink-0" />
            <span className="min-w-0 break-words">{shownAddress(look)}</span>
          </li>
        </ul>
        <p className="mt-6 text-xl font-bold tabular-nums">
          {rupees(price[choice.cycle])} <span className="text-[14px] font-medium">{every(choice.cycle)}</span>
        </p>
        {price.setup ? <p className="mt-1 text-[13.5px] tabular-nums">+ {rupees(price.setup)} setup. {SETUP_HALVES}</p> : null}
        <Button asChild className="mt-5 h-9 bg-white px-3.5 text-neutral-900 hover:bg-white/90">
          <a href="#build">Change</a>
        </Button>
      </div>
      <div className="m-2 rounded-2xl bg-card p-6 sm:p-10">
        <h2 className="mb-6 font-heading text-2xl font-bold tracking-tight" id={`${id}-title`}>
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

function GoodToKnow({ look, parts }: { look: NativeLook; parts: NativePart[] }) {
  const android = parts.includes("android"), app = android || parts.includes("webApp"), mail = parts.includes("mail");
  const lists = [
    {
      items: ["A logo and a colour", look.address === "ours" ? `The name you want before .${OUR_HOST}` : mail ? "A domain name, with a few records we send you" : "A domain name, with one record we send you", android && "A Google Play account in your hostel's name. Google charges for it once."],
      title: "You give",
    },
    { items: ["The software. You rent it.", app && "\"Powered by Softmato\" when the app opens", `The ${PLATFORM_NAME} name under the login form and at the end of documents`], title: "Stays ours" },
    { items: [`${PLATFORM_NAME}'s name and look come back after 3 days`, "Your residents, rooms, bills and logins stay as they are"], title: "If you stop paying" },
  ];

  const { accent, deep } = shadesOf(look);

  return (
    <section aria-labelledby="live" className="grid gap-4">
      <div className="scroll-rise relative isolate overflow-clip rounded-3xl p-6 pb-20 text-white sm:p-10 sm:pb-32" style={{ background: mix(deep, "#000000", 0.6) }}>
        {/* The light comes from below, away from the words. */}
        <WhenNear className="absolute inset-0 -z-10">
          <FrostGradient angle={180} color={accent} spread={0.2} />
        </WhenNear>
        <SectionTitle id="live">How it goes live</SectionTitle>
        <ol className="mt-8 grid gap-6 lg:grid-cols-5 lg:gap-5">
          {[
            ["You send us your package", "From your portal, with everything you want."],
            ["You sign and pay half of the setup", "Both in your portal. Our work starts that day."],
            ["We put it together", app ? "Your address, your app and your look." : "Your address and your look."],
            [`You try it for ${NATIVE_TEST_DAYS} days`, "With your own people first. We fix what is wrong."],
            ["You pay the rest, and we put it live", `${app ? "Once your app is on Google Play. " : ""}Your first period starts on that day, with ${NATIVE_PAY_DAYS} days to pay for it.`],
          ].map(([title, body], at) => (
            <li className="group relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 lg:block" key={title}>
              <span aria-hidden className="absolute top-3.5 -right-3 left-10 h-px bg-white/30 group-last:hidden max-lg:hidden" />
              <span aria-hidden className="grid size-7 place-items-center rounded-full bg-white text-[13px] font-bold text-neutral-900 tabular-nums">
                {at + 1}
              </span>
              <div className="lg:mt-4">
                <p className="font-semibold text-balance">{title}</p>
                <p className="mt-1 text-[14.5px]">{body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {lists.map((entry) => (
          <div className="scroll-rise rounded-2xl border border-border bg-card p-6" key={entry.title}>
            <h3 className="text-[17px] font-semibold">{entry.title}</h3>
            <ul className="mt-3 grid gap-2 text-[14.5px] text-pretty text-muted-foreground">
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
