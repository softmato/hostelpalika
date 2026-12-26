import Image from "next/image";

import { cn } from "@/lib/utils";

import { type NativeLook, PhoneFrame } from "./native-screen";

/** The hostel in the portal pictures. The people and the money in them are examples. */
export const HOME_LOOK: NativeLook = { color: "#0a8a4b", logo: null, name: "Education Light Hostel" };

/** Real screens of the app, taken on a phone with sample residents (`public/home/phone-*.webp`). */
export type HomePhoneShot =
  | "checkout"
  | "collect"
  | "dues"
  | "expenses"
  | "find"
  | "kyc"
  | "paid"
  | "sign"
  | "staff"
  | "start"
  | "statement";

export function HomePhone({
  alt,
  className,
  shot,
  sizes = "320px",
}: {
  alt: string;
  className?: string;
  shot: HomePhoneShot;
  sizes?: string;
}) {
  return (
    <PhoneFrame className={cn("shrink-0", className)}>
      <Image
        alt={alt}
        className="h-auto w-full rounded-[11.4cqw] bg-neutral-100"
        height={1404}
        sizes={sizes}
        src={`/home/phone-${shot}.webp`}
        width={720}
      />
    </PhoneFrame>
  );
}
