import type { CSSProperties, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Every section title on the home page: a strong first line and a quieter second
 * one that fill in from left to right, and the short pitch beside or under them.
 */
export function HomeHeading({
  align = "split",
  as: Title = "h2",
  children,
  className,
  id,
  lead,
  tail,
}: {
  align?: "center" | "split" | "stack";
  as?: "h1" | "h2";
  children?: ReactNode;
  className?: string;
  id: string;
  lead: string;
  tail: string;
}) {
  return (
    <div
      className={cn(
        align === "split" && "grid gap-4 lg:grid-cols-[1.5fr_1fr] lg:items-end lg:gap-16",
        align === "center" && "mx-auto max-w-4xl text-center",
        className,
      )}
    >
      <Title
        className="type-title font-heading font-extrabold text-foreground"
        id={id}
      >
        <span className="home-sweep">{lead}</span>{" "}
        <span className="block text-muted-foreground">
          <span className="home-sweep" style={{ "--i": 1 } as CSSProperties}>
            {tail}
          </span>
        </span>
      </Title>
      {children ? (
        <div className={cn("home-rise type-lead text-muted-foreground", align !== "split" && "mt-4")}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
