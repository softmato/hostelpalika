"use client";

import { PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import { hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";
import { isOurNativeAddress, type NativeAddress } from "@hostel/shared/plans/native-brand";
import { type CSSProperties, memo, type ReactNode, useState } from "react";

import list from "@/app/_components/native-shots.json";
import { cn } from "@/lib/utils";

type Name = { center: boolean; color: string; end?: boolean; font: string; h: number; kind: "name"; line?: boolean; room: number; size: number; tail?: boolean; text: string; weight: number; x: number; y: number };
type Logo = { h: number; kind: "logo"; radius: string; w: number; x: number; y: number };
const SHOTS = list as unknown as Record<ScreenId, { h: number; spots: (Logo | Name)[]; w: number; widths: number[] }>;

export type ScreenId = keyof typeof list;
/** What the visitor typed and chose: it stays in the browser. With no address said, it is their own. */
export type NativeLook = { address?: NativeAddress; color: string; host?: string; icon?: string | null; logo: string | null; name: string };

/** The hostel in the pictures, until the visitor types their own. */
export const SAMPLE_HOSTEL = "Himal Residency";
/** How our pictures look until a visitor makes them theirs. */
export const SAMPLE_LOOK: NativeLook = { color: hostelTheme().light.accent, logo: null, name: "" };
export const shownName = (look: NativeLook) => look.name.trim() || SAMPLE_HOSTEL;
/** Every shade the hostel's colour gives our screens. */
export const shadesOf = (look: NativeLook) => hostelTheme(readableBrandColor(look.color)).light;

/** An example until they type a name: the sample's own could be somebody's. */
const inAddress = (look: NativeLook) => look.name.toLowerCase().replace(/[^a-z0-9]/g, "") || "yourhostel";
/** The one they typed, for the kind of address that is asked about. */
const typedHost = (look: NativeLook) => (look.host && isOurNativeAddress(look.host) === (look.address === "ours") ? look.host : "");
export const shownDomain = (look: NativeLook) => {
  const own = typedHost({ ...look, address: "own" });
  return own ? own.split(".").slice(own.split(".").length > 2 ? 1 : 0).join(".") : `${inAddress(look)}.com`;
};
export const shownAddress = (look: NativeLook) => typedHost(look) || (look.address === "ours" ? `${inAddress(look)}.${new URL(PLATFORM_SITE_URL).host}` : `portal.${shownDomain(look)}`);

/**
 * A real screen of our portal or app, or a document it gives, wearing the visitor's name, logo and colour.
 * The picture is see-through where the brand's colour goes, so the colour is only its
 * background (`apps/web/scripts/native-shots.mjs` takes them). There are some thirty on the page,
 * so one is drawn again only when its look changes, not on every letter somebody types.
 */
export const NativeScreen = memo(function NativeScreen({ alt, className, eager = false, id, look, sizes }: { alt: string; className?: string; eager?: boolean; id: ScreenId; look: NativeLook; sizes: string }) {
  const { h, spots, w, widths } = SHOTS[id];
  const { accent, deep } = shadesOf(look);
  const [loaded, setLoaded] = useState(false);
  const ready = eager || loaded;
  // Decoded, and not only here: until it can be painted, its colour would be all there is to see.
  const seen = (image: HTMLImageElement) => void image.decode().then(() => setLoaded(true), () => {});
  const name = shownName(look);
  const at = (size: number) => `${(size / w) * 100}cqw`;

  return (
    <div className={cn("relative overflow-hidden bg-neutral-100 [container-type:inline-size]", className)} style={{ aspectRatio: `${w} / ${h}` }}>
      <img
        alt={alt}
        className={cn("absolute inset-0 size-full", !ready && "opacity-0")}
        decoding={eager ? "sync" : "async"}
        fetchPriority={eager ? "high" : undefined}
        height={h}
        loading={eager ? undefined : "lazy"}
        onLoad={(event) => seen(event.currentTarget)}
        ref={(image) => {
          if (image?.complete && !loaded) seen(image);
        }}
        sizes={sizes}
        src={`/native/${id}-${widths[0]}.webp`}
        srcSet={widths.map((width) => `/native/${id}-${width}.webp ${width}w`).join(", ")}
        style={{ backgroundColor: loaded ? accent : undefined }}
        width={w}
      />
      {ready
        ? spots.map((spot, index) => {
            const place = { left: at(spot.x), top: at(spot.y) };

            if (spot.kind === "logo") {
              const box = { ...place, borderRadius: spot.radius === "0px" ? "22%" : spot.radius, height: at(spot.h), width: at(spot.w) };

              return <HostelMark className="absolute" key={index} letter={at(spot.h * 0.55)} look={look} style={box} />;
            }

            const alone = spot.text === SAMPLE_HOSTEL;
            // Words on paper stay on their line. A sentence on a screen may wrap.
            const line = alone || spot.line;
            const last = spot.tail ? name.lastIndexOf(" ") : -1;

            return (
              <span
                aria-hidden
                className={cn("absolute", line && "truncate", spot.center && "text-center", spot.end && "text-right", spot.font === "heading" && "font-heading")}
                key={index}
                style={{ ...place, color: spot.color === "accent" ? accent : spot.color === "deep" ? deep : spot.color, fontSize: at(spot.size), fontWeight: spot.weight, lineHeight: line ? at(spot.h) : 1.6, width: at(spot.room) }}
              >
                {last > 0 ? (
                  <>
                    {name.slice(0, last)} <span style={{ color: accent }}>{name.slice(last + 1)}</span>
                  </>
                ) : (
                  spot.text.replace(SAMPLE_HOSTEL, name).replace("showcase.localhost", shownAddress(look))
                )}
              </span>
            );
          })
        : null}
    </div>
  );
});

/** Their logo, or the first letter of their name on their colour. `letter` is that letter's size. */
export function HostelMark({ className, letter, look, style }: { className?: string; letter: string; look: NativeLook; style?: CSSProperties }) {
  return look.logo ? (
    <img alt="" className={cn("object-contain", className)} src={look.logo} style={style} />
  ) : (
    <span aria-hidden className={cn("grid place-items-center font-bold text-white", className)} style={{ background: shadesOf(look).accent, fontSize: letter, lineHeight: 1, ...style }}>
      {shownName(look)[0]!.toUpperCase()}
    </span>
  );
}

type Framed = Omit<Parameters<typeof NativeScreen>[0], "className"> & { className?: string };

export function Laptop({ className, ...screen }: Framed) {
  return (
    <LaptopFrame className={className}>
      <NativeScreen {...screen} className="rounded-[1cqw]" />
    </LaptopFrame>
  );
}

/** The laptop itself. Sizes inside are in `cqw`: 100 is its width. */
export function LaptopFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("[container-type:inline-size]", className)}>
      <div className="rounded-t-[2.4cqw] bg-neutral-900 p-[1.2cqw] pb-[1.6cqw] shadow-xl ring-1 ring-black/10 dark:ring-white/15">{children}</div>
      <div className="relative -mx-[5%] h-[1.7cqw] rounded-b-[1.7cqw] bg-neutral-300 dark:bg-neutral-700">
        <div className="mx-auto h-1/2 w-[14%] rounded-b-[1cqw] bg-neutral-400/60 dark:bg-neutral-600" />
      </div>
    </div>
  );
}

export function Phone({ className, ...screen }: Framed) {
  return (
    <PhoneFrame className={className}>
      <NativeScreen {...screen} className="rounded-[11.4cqw]" />
    </PhoneFrame>
  );
}

/** The phone itself. Sizes inside are in `cqw`: 100 is its width. */
export function PhoneFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("[container-type:inline-size]", className)}>
      <div className="rounded-[14cqw] bg-neutral-900 p-[2.8cqw] shadow-xl ring-1 ring-black/10 dark:ring-white/20">{children}</div>
    </div>
  );
}
