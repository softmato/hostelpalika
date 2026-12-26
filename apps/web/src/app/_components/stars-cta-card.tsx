"use client";

import { mix } from "@hostel/shared/brand/themes";
import type { ReactNode } from "react";

import { FrostGradient } from "@/components/react-bits/frost-gradient";
import { WhenNear } from "@/components/react-bits/when-near";
import { cn } from "@/lib/utils";

import { HOME_LOOK } from "./home-shots";
import { shadesOf } from "./native-screen";

type StarsCtaCardProps = {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
};

const { accent, deep } = shadesOf(HOME_LOOK);

/**
 * The public site's high-emphasis callout: the frosted night sky of the Native Branding page
 * ("How it goes live"), in our own green. The light stays low, under the words.
 */
export function StarsCtaCard({
  children,
  className,
  contentClassName,
}: StarsCtaCardProps) {
  return (
    <section
      className={cn("relative isolate overflow-clip rounded-3xl", className)}
      style={{ background: mix(deep, "#000000", 0.6) }}
    >
      <WhenNear className="absolute inset-0 -z-10">
        <FrostGradient angle={180} color={accent} spread={0.06} />
      </WhenNear>
      <div className={contentClassName}>{children}</div>
    </section>
  );
}
