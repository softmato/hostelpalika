"use client";

import Image from "next/image";
import Link from "next/link";
import { Tabs } from "radix-ui";
import { type PointerEvent, useEffect, useRef, useState } from "react";

import { ArrowRight, Building2, Check, ChefHat, HardHat, LockKeyhole, UserRound, Users } from "@/components/icons";
import type { IconComponent } from "@/components/icons";

import { HomeHeading } from "./home-heading";

/** What each login opens and what it never shows — the same facts as `lib/role-pages.ts`. */
const ROLES: Array<{
  Icon: IconComponent;
  alt: string;
  closed: string[];
  href: string;
  image: string;
  line: string;
  name: string;
  opens: string[];
}> = [
  {
    Icon: Building2,
    alt: "Hostel owner’s dashboard with occupancy, dues and collections on a laptop and a phone",
    closed: [],
    href: "/for/owners",
    image: "/mockups/warden-dashboard.webp",
    line: "Sees everything, from anywhere.",
    name: "Owner",
    opens: ["Collections, dues and occupancy", "Staff logins and what each may do", "Expenses, statement and exports", "A record of who changed what"],
  },
  {
    Icon: HardHat,
    alt: "Warden’s night status list on a laptop and a phone",
    closed: ["Rent rates", "Reversing a payment", "Payout details"],
    href: "/for/wardens",
    image: "/mockups/attendance.webp",
    line: "Runs the floor with only the access you give.",
    name: "Warden",
    opens: ["Residents and rooms", "Payment checks and cash", "Night status", "Complaints and repairs"],
  },
  {
    Icon: ChefHat,
    alt: "Weekly hostel food menu on a laptop and a phone",
    closed: ["The rent book", "Residents' payments"],
    href: "/for/cooks",
    image: "/mockups/food.webp",
    line: "Has a kitchen screen and nothing else to learn.",
    name: "Cook",
    opens: ["The week’s menu", "Khata asks from residents", "Photos of the meals"],
  },
  {
    Icon: Users,
    alt: "Resident’s fees and payments on a laptop and a phone",
    closed: ["Any other resident’s records"],
    href: "/for/residents",
    image: "/mockups/resident-portal-feepayment.webp",
    line: "Pays and asks without coming to the office.",
    name: "Resident",
    opens: ["Bills, receipts and a statement", "Night status and SOS", "Menu and notices", "Complaints and repairs"],
  },
  {
    Icon: UserRound,
    alt: "Parent’s view of their child’s hostel on a laptop and a phone",
    closed: ["Any other child", "A live location"],
    href: "/for/parents",
    image: "/mockups/guardian-portal.webp",
    line: "Stops calling to ask, because they can see.",
    name: "Parent",
    opens: ["Their child’s fees", "Notices and the food menu", "SOS alerts"],
  },
];

/** One name in the bar. Both copies must measure the same. */
const TAB = "flex min-h-11 shrink-0 items-center gap-2 px-4 text-sm font-bold sm:px-5";

/**
 * One screen for five people. The black pill is a second copy of the bar in white ink,
 * cut to the open name (`clip-path`): it slides under the pointer and no name is ever
 * covered on the way.
 */
export function HomeRoles() {
  const [active, setActive] = useState(ROLES[0].name);
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const place = () => {
      const tab = bar.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!tab || !pillRef.current) return;
      const left = tab.offsetLeft;
      const right = bar.clientWidth - left - tab.offsetWidth;
      pillRef.current.style.clipPath = `inset(4px ${right}px 4px ${left}px round 999px)`;
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(bar);
    return () => resized.disconnect();
  }, [active]);

  // Only a moving mouse opens a name: the page scrolling under a still one does not.
  const openOnHover = (event: PointerEvent, name: string) => {
    if (event.pointerType === "mouse" && (event.movementX || event.movementY)) setActive(name);
  };

  return (
    <section aria-labelledby="home-roles-title" className="home-screen py-16">
      <div className="mx-auto w-full max-w-[1448px] px-4 sm:px-6">
        <HomeHeading align="center" id="home-roles-title" lead="One hostel." tail="A login for everyone in it." />

        <Tabs.Root className="mt-6" onValueChange={setActive} value={active}>
          <div className="no-scrollbar -mx-4 flex overflow-x-auto px-4 sm:mx-0 sm:justify-center sm:px-0">
            <div className="relative shrink-0 rounded-full bg-muted" ref={barRef}>
              <Tabs.List aria-label="People in the hostel" className="flex p-1">
                {ROLES.map(({ Icon, name }) => (
                  <Tabs.Trigger
                    className={`${TAB} cursor-pointer rounded-full text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand-teal`}
                    key={name}
                    onPointerMove={(event) => openOnHover(event, name)}
                    value={name}
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    {name}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 flex bg-foreground p-1 text-background transition-[clip-path] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] [clip-path:inset(4px_80%_4px_4px_round_999px)] motion-reduce:transition-none"
                ref={pillRef}
              >
                {ROLES.map(({ Icon, name }) => (
                  <span className={TAB} key={name}>
                    <Icon className="size-4 shrink-0" />
                    {name}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 grid lg:mt-[3svh]">
            {ROLES.map((role) => (
              <Tabs.Content
                className="home-panel grid gap-8 rounded-3xl outline-none [grid-area:1/1] focus-visible:ring-2 focus-visible:ring-brand-teal lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] lg:items-center lg:gap-14"
                forceMount
                key={role.name}
                value={role.name}
              >
                <div className="home-panel-shot home-lid">
                  <Image
                    alt={role.alt}
                    className="mx-auto h-auto max-h-[60svh] w-full object-contain"
                    height={1024}
                    sizes="(min-width: 1024px) 860px, 100vw"
                    src={role.image}
                    width={1536}
                  />
                </div>
                <div className="home-panel-text">
                  <h3 className="type-head font-heading font-bold text-foreground">
                    <span className="sr-only">{role.name}: </span>
                    {role.line}
                  </h3>
                  <p className="type-note mt-6 font-bold text-muted-foreground">Opens</p>
                  <ul className="mt-2 space-y-2">
                    {role.opens.map((item) => (
                      <li className="type-body flex gap-3 font-semibold text-foreground" key={item}>
                        <Check aria-hidden className="mt-1 size-4 shrink-0 text-brand-teal" />
                        {item}
                      </li>
                    ))}
                  </ul>
                  <p className="type-note mt-5 font-bold text-muted-foreground">Stays closed</p>
                  <ul className="mt-2 space-y-2">
                    {(role.closed.length ? role.closed : ["Nothing. It is your hostel."]).map((item) => (
                      <li className="type-body flex gap-3 text-muted-foreground" key={item}>
                        {role.closed.length ? <LockKeyhole aria-hidden className="mt-1 size-4 shrink-0" /> : null}
                        {item}
                      </li>
                    ))}
                  </ul>
                  <Link
                    className="mt-4 inline-flex min-h-11 items-center type-body gap-1.5 font-bold text-foreground underline-offset-4 hover:underline"
                    href={role.href}
                  >
                    What the {role.name.toLowerCase()} can do <ArrowRight aria-hidden className="size-4" />
                  </Link>
                </div>
              </Tabs.Content>
            ))}
          </div>
        </Tabs.Root>
      </div>
    </section>
  );
}
