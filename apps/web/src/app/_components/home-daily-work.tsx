"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import {
  ArrowRight,
  Bell,
  CalendarCheck,
  Check,
  Layers,
  MessageSquare,
  Moon,
  Package,
  Utensils,
  Wrench,
} from "@/components/icons";
import type { IconComponent } from "@/components/icons";
import { cn } from "@/lib/utils";

import { HomeHeading } from "./home-heading";
import { HOME_LOOK, HomePhone } from "./home-shots";
import { NativeScreen } from "./native-screen";

/** The rest of the software, named once each. */
const ALSO: Array<{ Icon: IconComponent; href: string; label: string }> = [
  { Icon: Moon, href: "/features#attendance-safety", label: "Night status and SOS" },
  { Icon: Utensils, href: "/features#mess-food-management", label: "Food menu" },
  { Icon: Wrench, href: "/features#resident-room-management", label: "Repairs" },
  { Icon: MessageSquare, href: "/features#resident-room-management", label: "Complaints" },
  { Icon: Bell, href: "/features#parent-portal", label: "Notices" },
  { Icon: Package, href: "/hostel-management-software", label: "Inventory" },
  { Icon: CalendarCheck, href: "/features#listing-marketing", label: "Bookings" },
  { Icon: Layers, href: "/blog/manage-multiple-hostel-branches", label: "Branches" },
];

function Cell({
  body,
  children,
  className,
  enter = "home-unveil",
  href,
  index,
  points,
  side = false,
  title,
}: {
  body: string;
  children: ReactNode;
  className: string;
  /** How the card arrives (`globals.css`). */
  enter?: "home-stand" | "home-unveil";
  href: string;
  index: number;
  points?: string[];
  /** The words sit beside the picture from `sm` up, instead of above it. */
  side?: boolean;
  title: string;
}) {
  return (
    <article
      className={cn(
        enter,
        "group relative flex flex-col overflow-clip rounded-[2rem] bg-muted text-foreground",
        side && "sm:flex-row",
        className,
      )}
      style={{ "--i": index } as CSSProperties}
    >
      <div className={cn("p-6 lg:p-7", side ? "flex flex-col sm:w-[46%] sm:shrink-0" : "pb-0 lg:pb-0")}>
        <h3 className="type-card font-heading font-bold">
          <Link
            className="outline-none after:absolute after:inset-0 after:z-10 after:rounded-[2rem] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-teal"
            href={href}
          >
            {title}
            <ArrowRight
              aria-hidden
              className="ml-2 inline size-5 transition-transform duration-300 group-hover:translate-x-1"
            />
          </Link>
        </h3>
        <p className={cn("type-body mt-2 max-w-lg text-muted-foreground transition-opacity duration-300", enter === "home-stand" && !side && "lg:group-hover:opacity-0")}>
          {body}
        </p>
        {points ? (
          <ul className={cn("mt-5 gap-x-6 gap-y-2.5", side ? "grid lg:mt-auto" : "flex flex-wrap")}>
            {points.map((point) => (
              <li className="type-body flex items-start gap-2 font-semibold" key={point}>
                <Check aria-hidden className="mt-1 size-4 shrink-0 text-brand-teal" />
                {point}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className={cn("home-lift relative min-h-[300px] flex-1 [container-type:size] lg:min-h-0", !side && "mt-5")}>{children}</div>
    </article>
  );
}

/** A picture that stands on the card's bottom edge, cut by it. */
const LIFT = "origin-top transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none";

/**
 * Under the pointer a short card (270px) shows a little more of its picture: it slides up to
 * just under the title, over the line of text. `100cqh` is the picture's own part.
 */
const PULL = "lg:group-hover:translate-y-[calc(100cqh-204px)] lg:group-hover:scale-[1.03]";

function Paper({ alt, className, id }: { alt: string; className?: string; id: "receipt" | "report" }) {
  return (
    <div className={cn("overflow-hidden rounded-xl shadow-[0_24px_60px_-28px_rgba(0,0,0,0.5)] ring-1 ring-black/10", LIFT, PULL, className)}>
      <NativeScreen alt={alt} id={id} look={HOME_LOOK} sizes="(min-width: 1024px) 480px, 90vw" />
    </div>
  );
}

const PHONE = "absolute left-1/2 top-0 -translate-x-1/2";

/** The work of every day: the people and the money first, then the paperwork. */
export function HomeDailyWork() {
  return (
    <>
      <section aria-labelledby="home-daily-title" className="home-screen pt-16">
        <div className="mx-auto w-full max-w-[1448px] px-4 sm:px-6">
          <HomeHeading id="home-daily-title" lead="Residents, money and staff," tail="in the same place.">
            <p>These are the screens a hostel opens every day, on the phone and on the web.</p>
          </HomeHeading>

          <div className="mt-8 grid gap-4 lg:mt-[3.5svh] lg:h-[clamp(430px,60svh,660px)] lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] lg:gap-5">
            <Cell
              body="Everyone living with you, with their room, rent, deposit and papers."
              className="lg:col-span-8"
              href="/features#resident-room-management"
              index={0}
              points={["Add by form, QR or link", "Check out and settle the last bill", "Remove, and the bed is free"]}
              title="Resident management"
            >
              <div className={cn("ml-6 overflow-hidden rounded-tl-2xl shadow-[0_0_60px_-24px_rgba(0,0,0,0.4)] ring-1 ring-black/5 dark:ring-white/10 lg:ml-7", LIFT, "group-hover:-translate-y-3 lg:group-hover:scale-[1.03]")}>
                <NativeScreen
                  alt="Residents list on the web portal with one resident’s room, rent, deposit and a check-out button"
                  className="w-[190%] max-w-none sm:w-full"
                  id="admin-people"
                  look={HOME_LOOK}
                  sizes="(min-width: 1024px) 1000px, 190vw"
                />
              </div>
            </Cell>

            <Cell
              body="Debit, credit and the balance after each line, as PDF or for Excel."
              className="lg:col-span-4"
              href="/features#reports-analytics"
              index={1}
              title="Hostel statement"
            >
              <HomePhone
                alt="Hostel statement in the app: rent received from residents, with the running balance after each line"
                className={cn(PHONE, "w-[260px]", LIFT, "group-hover:-translate-y-4 group-hover:scale-[1.04]")}
                shot="statement"
              />
            </Cell>
          </div>
        </div>
      </section>

      <section aria-label="Expenses, reports, receipts, staff and dues" className="home-screen !min-h-0 pb-16 pt-4 lg:!pt-0">
        <div className="mx-auto w-full max-w-[1448px] px-4 sm:px-6">
          <div className="grid gap-4 lg:grid-cols-6 lg:grid-rows-[270px_410px] lg:gap-5">
            <Cell
              body="Salary, food, gas and repairs, with the bill’s photo."
              className="lg:col-span-2"
              enter="home-stand"
              href="/features#reports-analytics"
              index={0}
              title="Expenses"
            >
              <HomePhone
                alt="Hostel expenses for the month in the app, by category, with money in, money out and what is left"
                className={cn(PHONE, "w-[260px]", LIFT, PULL)}
                shot="expenses"
              />
            </Cell>

            <Cell
              body="Billed, collected and still owed, every month."
              className="lg:col-span-2"
              enter="home-stand"
              href="/features#reports-analytics"
              index={1}
              title="Monthly reports"
            >
              <Paper alt="Monthly hostel report as a PDF, with rent billed and collected over six months" className="absolute inset-x-5 top-0" id="report" />
            </Cell>

            <Cell
              body="With your hostel’s name and a code anyone can check."
              className="lg:col-span-2"
              enter="home-stand"
              href="/features#fee-collection-billing"
              index={2}
              title="Automatic receipts"
            >
              <Paper
                alt="Certified rent receipt with the resident’s name, the amount in words and a QR code to check it"
                className="absolute inset-x-6 top-3 -rotate-2 group-hover:rotate-0"
                id="receipt"
              />
            </Cell>

            <Cell
              body="Wardens and cooks sign in as themselves."
              className="lg:col-span-3"
              enter="home-stand"
              href="/for/wardens"
              index={1}
              points={["Permissions for each warden", "Rent rates stay with you", "Cash given to staff is counted"]}
              side
              title="Staff access"
            >
              <HomePhone
                alt="A warden’s permissions in the app: see payments, approve payments and record cash are switched on"
                className={cn(PHONE, "top-7 w-[250px]", LIFT, "group-hover:-translate-y-5 group-hover:scale-[1.04]")}
                shot="staff"
              />
            </Cell>

            <Cell
              body="Open a month and see who has paid and who owes."
              className="lg:col-span-3"
              enter="home-stand"
              href="/features#fee-collection-billing"
              index={2}
              points={["Paid, part paid and overdue", "Late fine, if you want one", "Old dues brought along"]}
              side
              title="Monthly dues"
            >
              <HomePhone
                alt="Payments screen in the app for the month of Mangsir, with the residents who still owe rent"
                className={cn(PHONE, "top-7 w-[250px]", LIFT, "group-hover:-translate-y-5 group-hover:scale-[1.04]")}
                shot="dues"
              />
            </Cell>
          </div>

          <div className="home-rise mt-6 flex flex-col gap-3 lg:mt-[2svh] lg:flex-row lg:items-center lg:gap-6">
            <p className="shrink-0 text-base font-bold text-foreground">Also inside</p>
            <ul className="flex flex-wrap gap-x-5">
              {ALSO.map(({ Icon, href, label }) => (
                <li key={label}>
                  <Link
                    className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
                    href={href}
                  >
                    <Icon aria-hidden className="size-4" />
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
