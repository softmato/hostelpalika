"use client";

import { hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";
import { useState } from "react";

import list from "@/app/_components/native-shots.json";
import { cn } from "@/lib/utils";

type Name = { center: boolean; color: string; font: string; h: number; kind: "name"; room: number; size: number; tail?: boolean; text: string; weight: number; x: number; y: number };
type Logo = { h: number; kind: "logo"; radius: string; w: number; x: number; y: number };
const SHOTS = list as unknown as Record<ScreenId, { h: number; spots: (Logo | Name)[]; w: number; widths: number[] }>;

export type ScreenId = keyof typeof list;
/** What the visitor typed: it stays in the browser. */
export type NativeLook = { color: string; logo: string | null; name: string };

/** The hostel in the pictures, until the visitor types their own. */
export const SAMPLE_HOSTEL = "Himal Residency";
export const shownName = (look: NativeLook) => look.name.trim() || SAMPLE_HOSTEL;
export const shownDomain = (look: NativeLook) => `${shownName(look).toLowerCase().replace(/[^a-z0-9]/g, "") || "yourhostel"}.com`;

/**
 * A real screen of our portal or app, wearing the visitor's name, logo and colour.
 * The picture is see-through where the brand's colour goes, so the colour is only its
 * background (`apps/web/scripts/native-shots.mjs` takes them).
 */
export function NativeScreen({ alt, className, eager = false, id, look, sizes }: { alt: string; className?: string; eager?: boolean; id: ScreenId; look: NativeLook; sizes: string }) {
  const { h, spots, w, widths } = SHOTS[id];
  const { accent } = hostelTheme(readableBrandColor(look.color)).light;
  const [ready, setReady] = useState(eager);
  const name = shownName(look);
  const at = (size: number) => `${(size / w) * 100}cqw`;

  return (
    <div className={cn("relative overflow-hidden bg-muted [container-type:inline-size]", className)} style={{ aspectRatio: `${w} / ${h}` }}>
      <img
        alt={alt}
        className={cn("absolute inset-0 size-full", !ready && "opacity-0")}
        decoding="async"
        fetchPriority={eager ? "high" : undefined}
        height={h}
        loading={eager ? undefined : "lazy"}
        onLoad={() => setReady(true)}
        ref={(image) => {
          if (image?.complete) setReady(true);
        }}
        sizes={sizes}
        src={`/native/${id}-${widths[0]}.webp`}
        srcSet={widths.map((width) => `/native/${id}-${width}.webp ${width}w`).join(", ")}
        style={{ backgroundColor: accent }}
        width={w}
      />
      {ready
        ? spots.map((spot, index) => {
            const place = { left: at(spot.x), top: at(spot.y) };

            if (spot.kind === "logo") {
              const box = { ...place, borderRadius: spot.radius === "0px" ? "22%" : spot.radius, height: at(spot.h), width: at(spot.w) };

              return look.logo ? (
                <img alt="" className="absolute object-contain" key={index} src={look.logo} style={box} />
              ) : (
                <span aria-hidden className="absolute grid place-items-center font-bold text-white" key={index} style={{ ...box, background: accent, fontSize: at(spot.h * 0.55) }}>
                  {name[0]!.toUpperCase()}
                </span>
              );
            }

            const alone = spot.text === SAMPLE_HOSTEL;
            const last = spot.tail ? name.lastIndexOf(" ") : -1;

            return (
              <span
                aria-hidden
                className={cn("absolute", alone && "truncate", spot.center && "text-center", spot.font === "heading" && "font-heading")}
                key={index}
                style={{ ...place, color: spot.color === "accent" ? accent : spot.color, fontSize: at(spot.size), fontWeight: spot.weight, lineHeight: alone ? at(spot.h) : 1.6, width: at(spot.room) }}
              >
                {last > 0 ? (
                  <>
                    {name.slice(0, last)} <span style={{ color: accent }}>{name.slice(last + 1)}</span>
                  </>
                ) : (
                  spot.text.replace(SAMPLE_HOSTEL, name)
                )}
              </span>
            );
          })
        : null}
    </div>
  );
}

type Framed = Omit<Parameters<typeof NativeScreen>[0], "className"> & { className?: string };

export function Laptop({ className, ...screen }: Framed) {
  return (
    <div className={cn("[container-type:inline-size]", className)}>
      <div className="rounded-t-[2.4cqw] bg-neutral-900 p-[1.2cqw] pb-[1.6cqw] shadow-xl ring-1 ring-black/10 dark:ring-white/15">
        <NativeScreen {...screen} className="rounded-[1cqw]" />
      </div>
      <div className="relative -mx-[5%] h-[1.7cqw] rounded-b-[1.7cqw] bg-neutral-300 dark:bg-neutral-700">
        <div className="mx-auto h-1/2 w-[14%] rounded-b-[1cqw] bg-neutral-400/60 dark:bg-neutral-600" />
      </div>
    </div>
  );
}

export function Phone({ className, ...screen }: Framed) {
  return (
    <div className={cn("[container-type:inline-size]", className)}>
      <div className="rounded-[14cqw] bg-neutral-900 p-[2.8cqw] shadow-xl ring-1 ring-black/10 dark:ring-white/20">
        <NativeScreen {...screen} className="rounded-[11.4cqw]" />
      </div>
    </div>
  );
}
