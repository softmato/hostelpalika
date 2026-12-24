"use client";

import { hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";
import { useEffect, useState } from "react";

import { Input } from "@/app/_components/shared-ui";

/**
 * What a hostel's own app looks like, drawn from the name, logo and colour typed here:
 * the icon on a phone, the opening screen and the login page at their own address.
 * Nothing is uploaded; the picture stays in the browser.
 */
export function NativePreview({ name: first = "", logoUrl: kept = null }: { logoUrl?: string | null; name?: string }) {
  const [name, setName] = useState(first);
  const [color, setColor] = useState("#7a1f2b");
  const [picked, setPicked] = useState<string | null>(null);
  const logo = picked ?? kept;
  const { accent, deep } = hostelTheme(readableBrandColor(color)).light;
  const shown = name.trim() || "Your Hostel";
  const domain = shown.toLowerCase().replace(/[^a-z0-9]/g, "") || "yourhostel";

  useEffect(() => () => {
    if (picked) URL.revokeObjectURL(picked);
  }, [picked]);

  const mark = (size: string, letter: string) =>
    logo ? (
      <img alt="" className={`${size} object-contain`} src={logo} />
    ) : (
      <span className={`${size} grid place-items-center font-extrabold text-white ${letter}`} style={{ background: accent }}>
        {shown[0]!.toUpperCase()}
      </span>
    );

  return (
    <div className="grid gap-6">
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto]">
        <Input label="Your hostel's name" name="preview-name" onChange={(event) => setName(event.target.value.slice(0, 40))} placeholder="Your Hostel" value={name} />
        <label className="grid h-11 cursor-pointer place-items-center whitespace-nowrap rounded-lg border border-border px-4 text-[13px] font-semibold hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          {logo ? "Change logo" : "Add logo"}
          <input
            accept="image/*"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) setPicked(URL.createObjectURL(file));
            }}
            type="file"
          />
        </label>
        <input
          aria-label="Your colour"
          className="h-11 w-14 cursor-pointer rounded-lg border border-border bg-background p-1"
          onChange={(event) => setColor(event.target.value.toLowerCase())}
          type="color"
          value={color}
        />
      </div>

      <div aria-hidden className="grid gap-4 text-[#1c1917] sm:grid-cols-3">
        <Phone label="On the phone">
          <div className="grid h-full grid-cols-3 content-start gap-x-2 gap-y-4 bg-gradient-to-b from-slate-300 to-slate-400 px-4 pt-10">
            <span className="grid justify-items-center gap-1">
              <span className="grid size-11 place-items-center overflow-hidden rounded-xl bg-white">{mark("size-11", "text-lg")}</span>
              <span className="w-full truncate text-center text-[9px] font-medium">{shown}</span>
            </span>
            {[0, 1, 2, 3, 4].map((at) => (
              <span className="grid justify-items-center gap-1" key={at}>
                <span className="size-11 rounded-xl bg-white/45" />
                <span className="h-1.5 w-7 rounded-full bg-white/45" />
              </span>
            ))}
          </div>
        </Phone>
        <Phone label="When it opens">
          <div className="grid h-full place-items-center bg-white">
            <div className="grid justify-items-center gap-3 px-4">
              <span className="overflow-hidden rounded-2xl">{mark("size-16", "text-3xl")}</span>
              <span className="text-center text-[15px] font-bold">{shown}</span>
            </div>
            <span className="absolute bottom-5 text-[8px] text-neutral-500">Powered by Softmato</span>
          </div>
        </Phone>
        <Phone label="At your own address">
          <div className="flex h-full flex-col bg-white">
            <div className="mx-3 mt-4 truncate rounded-full bg-neutral-100 px-3 py-1.5 text-center text-[9px]">portal.{domain}.com</div>
            <div className="grid flex-1 content-center gap-2.5 px-5">
              <span className="mx-auto overflow-hidden rounded-xl">{mark("size-11", "text-lg")}</span>
              <span className="truncate text-center text-[13px] font-bold">{shown}</span>
              <span className="h-7 rounded-lg border border-neutral-300" />
              <span className="h-7 rounded-lg border border-neutral-300" />
              <span className="grid h-7 place-items-center rounded-lg text-[10px] font-semibold text-white" style={{ background: `linear-gradient(180deg, ${accent}, ${deep})` }}>
                Log in
              </span>
            </div>
          </div>
        </Phone>
      </div>
    </div>
  );
}

function Phone({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <figure className="grid justify-items-center gap-2">
      <div className="relative h-[320px] w-[170px] overflow-hidden rounded-[28px] border-[5px] border-neutral-900">{children}</div>
      <figcaption className="text-[12.5px] text-muted-foreground">{label}</figcaption>
    </figure>
  );
}
