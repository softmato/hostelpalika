import Link from "next/link";

import { ArrowUpRight, Smartphone } from "@/components/icons";
import { cn } from "@/lib/utils";

/** From pricing and from Inside Custom Branding to the page about a hostel's own app. */
export function NativeBrandingLink({ className }: { className?: string }) {
  return (
    <Link
      className={cn("group flex items-center gap-4 rounded-2xl border border-border bg-card p-5 transition hover:border-brand-teal/50", className)}
      href="/native-branding"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-teal-soft text-brand-teal">
        <Smartphone className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Your hostel&apos;s own app</span>
        <span className="block text-[13.5px] text-muted-foreground">Your own web address, app and mail: Native Branding.</span>
      </span>
      <ArrowUpRight className="size-5 shrink-0 text-muted-foreground transition group-hover:text-brand-teal" />
    </Link>
  );
}
