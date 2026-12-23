"use client";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import type { NativePrice } from "@hostel/shared/plans/native-brand";
import { type FormEvent, useState } from "react";

import { NativePreview } from "@/app/_components/native-branding-preview";
import { PublicShell } from "@/app/_components/shared";
import { Input, TextArea } from "@/app/_components/shared-ui";
import { Bell, CheckCircle2, Globe, Mail, Smartphone } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";

/** `/native-branding`: what a hostel gets under its own name, and Contact sales (docs/NATIVE_BRANDING.md I4). */
const GETS: { body: string; icon: typeof Globe; title: string }[] = [
  { body: "Residents, wardens and cooks log in at your address, like portal.yourhostel.com.", icon: Globe, title: "Your own address" },
  { body: "Your name and icon on Google Play. On iPhone, people add it to their Home Screen.", icon: Smartphone, title: "Your own app" },
  { body: "Bills, receipts and notices come from your domain.", icon: Mail, title: "Your own mail" },
  { body: "Every notification shows your name and icon.", icon: Bell, title: "Your own notifications" },
];

const STEPS = [
  "Send us your name and number. We call you.",
  "Sign the agreement in your portal and pay half of the setup.",
  "Send your logo and colour. We build the app and set up your address and mail.",
  "Try it with your own people first.",
  "Pay the rest. We put it live, and your first period starts that day.",
];

const LISTS = [
  { items: ["A logo and a colour", "A domain name, and one or two records added to it", "A Google Play account in your hostel's name, which Google charges for once"], title: "You give" },
  { items: ["The software, which you rent", "\"Powered by Softmato\" when the app opens", `The ${PLATFORM_NAME} name under the login form and at the end of documents`], title: "Stays ours" },
  { items: [`${PLATFORM_NAME}'s name and look come back after 3 days`, "Your residents, rooms, bills and logins stay as they are", "Everybody keeps working at hostelpalika.com"], title: "If you stop paying" },
];

const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;

export function PublicNativeBrandingPage({ price }: { price: NativePrice }) {
  return (
    <PublicShell>
      <div className="mx-auto grid max-w-5xl gap-16 px-6 py-16">
        <section className="grid gap-8">
          <div className="mx-auto max-w-2xl text-center">
            <h1 className="font-heading text-3xl font-bold tracking-tight sm:text-4xl">Your hostel&apos;s own app</h1>
            <p className="mt-3 text-muted-foreground">Everything in {PLATFORM_NAME}, under your name, logo and web address.</p>
            <Button asChild className="mt-6">
              <a href="#contact">Contact sales</a>
            </Button>
          </div>
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-8">
            <h2 className="mb-5 text-[17px] font-bold">See it with your name</h2>
            <NativePreview />
          </div>
        </section>

        <section aria-label="What you get" className="grid gap-4 sm:grid-cols-2">
          {GETS.map(({ body, icon: Icon, title }) => (
            <div className="rounded-2xl border border-border bg-card p-5" key={title}>
              <span className="mb-3 grid size-10 place-items-center rounded-xl bg-brand-teal-soft text-brand-teal">
                <Icon className="size-5" />
              </span>
              <h2 className="font-semibold">{title}</h2>
              <p className="mt-1 text-[14px] leading-6 text-muted-foreground">{body}</p>
            </div>
          ))}
        </section>

        <section>
          <h2 className="mb-5 font-heading text-2xl font-bold tracking-tight">Price</h2>
          <div className="grid gap-4 sm:grid-cols-4">
            {[["Setup, once", price.setup], ["1 month", price.monthly], ["6 months", price.halfYearly], ["1 year", price.annual]].map(([label, amount]) => (
              <div className="rounded-2xl border border-border bg-card p-5" key={label}>
                <p className="text-[13px] text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-bold">{rupees(amount as number)}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-muted-foreground">On top of your {PLATFORM_NAME} plan. All your branches are included.</p>
        </section>

        <section>
          <h2 className="mb-5 font-heading text-2xl font-bold tracking-tight">How it works</h2>
          <ol className="grid gap-3">
            {STEPS.map((step, at) => (
              <li className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4" key={step}>
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-teal text-[13px] font-bold text-white">{at + 1}</span>
                <span className="pt-0.5 text-[14.5px]">{step}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          {LISTS.map((list) => (
            <div className="rounded-2xl border border-border bg-card p-5" key={list.title}>
              <h2 className="mb-3 font-semibold">{list.title}</h2>
              <ul className="grid gap-2 text-[14px] text-muted-foreground">
                {list.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <ContactSales />
      </div>
    </PublicShell>
  );
}

function ContactSales() {
  const [state, setState] = useState<"busy" | "idle" | "sent">("idle");
  const [error, setError] = useState("");

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { message, ...fields } = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setState("busy");
    setError("");
    try {
      await browserApi("/api/v1/public/sales-leads", { body: JSON.stringify({ ...fields, ...(message?.trim() ? { message } : {}) }), method: "POST" });
      setState("sent");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send. Try again.");
      setState("idle");
    }
  }

  return (
    <section className="mx-auto w-full max-w-xl scroll-mt-24 rounded-2xl border border-border bg-card p-6 sm:p-8" id="contact">
      <h2 className="mb-5 font-heading text-2xl font-bold tracking-tight">Contact sales</h2>
      {state === "sent" ? (
        <p className="flex items-center gap-2 font-semibold" role="status">
          <CheckCircle2 className="size-5 text-brand-teal" /> Thanks. We will call you.
        </p>
      ) : (
        <form className="grid gap-4" onSubmit={(event) => void send(event)}>
          <Input label="Hostel name" name="hostelName" required />
          <Input autoComplete="name" label="Your name" name="name" required />
          <Input autoComplete="tel" label="Phone" name="phone" required type="tel" />
          <TextArea label="Message (optional)" name="message" />
          {error ? (
            <p className="text-[13px] text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div>
            <Button disabled={state === "busy"} type="submit">
              Send
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
