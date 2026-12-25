"use client";

import type { NativePart } from "@hostel/shared/plans/native-brand";
import { NATIVE_ONCE, nativeGuide, type NativeHow, nativeStepsOf } from "@hostel/shared/plans/native-guide";
import { useState } from "react";

import { CopyButton } from "@/app/_components/payment-method-ui";
import { BookOpen, ChevronDown, ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** What to do, in order, with what to copy and where to go. */
export function HowList({ how }: { how: NativeHow[] }) {
  return (
    <ol className="list-decimal space-y-3 pl-5 text-[13.5px] leading-6 marker:text-muted-foreground">
      {how.map(({ code, link, text }) => (
        <li className="pl-1" key={text}>
          {text}
          {code ? (
            <span className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-muted/60 py-1 pl-3 pr-1">
              <code className="min-w-0 break-all text-[12.5px]">{code}</code>
              <CopyButton label={code} value={code} />
            </span>
          ) : null}
          {link ? (
            <a className="mt-1 flex w-fit items-center gap-1.5 font-medium text-brand-teal hover:underline" href={link.href} rel="noreferrer" target="_blank">
              {link.label}
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function Entry({ how, number, title, when }: { how: NativeHow[]; number: number; title: string; when: string }) {
  return (
    <details className="group border-b border-border/60 last:border-0">
      <summary className="flex min-h-12 cursor-pointer items-center gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-[12px] font-semibold tabular-nums group-open:bg-brand-teal group-open:text-white">{number}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium">{title}</span>
          <span className="block text-[12.5px] text-muted-foreground">{when}</span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="pb-4 pl-9">
        <HowList how={how} />
      </div>
    </details>
  );
}

/** How to take a client live, start to end. With a client open, its own names are filled in and only its package's steps are shown. */
export function NativeGuideButton({ parts, slug }: { parts?: NativePart[]; slug?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)} size="sm" variant="outline">
        <BookOpen className="size-4" />
        Guide
      </Button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>How to set up Native Branding</DialogTitle>
            <DialogDescription>What to do, when, and who does it.</DialogDescription>
          </DialogHeader>
          <Tabs className="min-h-0 flex-1" defaultValue="client">
            <TabsList variant="line">
              <TabsTrigger value="client">For each client</TabsTrigger>
              <TabsTrigger value="once">Once, for all</TabsTrigger>
            </TabsList>
            <TabsContent className="min-h-0 overflow-y-auto pr-1" value="client">
              {nativeStepsOf(nativeGuide(slug), parts).map((step, index) => (
                <Entry how={step.how} key={step.key} number={index + 1} title={step.title} when={`${step.who} · ${step.when}`} />
              ))}
            </TabsContent>
            <TabsContent className="min-h-0 overflow-y-auto pr-1" value="once">
              {NATIVE_ONCE.map((one, index) => (
                <Entry how={one.how} key={one.title} number={index + 1} title={one.title} when={one.when} />
              ))}
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}
