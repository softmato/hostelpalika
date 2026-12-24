"use client";

import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

/** What a control means, on hover or keyboard focus. Never the only place a needed fact is said. */
function Tooltip({ children, content, side = "bottom" }: { children: React.ReactElement; content: React.ReactNode; side?: "bottom" | "top" }) {
  return (
    <TooltipPrimitive.Provider delayDuration={150}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            className={cn(
              "z-50 max-w-72 rounded-lg bg-popover px-3.5 py-3 text-[13px] leading-5 text-popover-foreground shadow-md ring-1 ring-foreground/10",
              "duration-100 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 motion-reduce:animate-none",
            )}
            collisionPadding={12}
            side={side}
            sideOffset={6}
          >
            {content}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

export { Tooltip };
