"use client";

import { motion, useMotionValueEvent, useScroll } from "framer-motion";
import Image from "next/image";
import Link from "next/link";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";

import { PLATFORM_NAME, PLATFORM_VENDOR } from "@hostel/shared/brand/brand";

import { ArrowRight, Download, Fingerprint, History, LockKeyhole, QrCode, Receipt, ScrollText, ShieldCheck, UserPlus, Wallet } from "@/components/icons";
import type { IconComponent } from "@/components/icons";
import { cn } from "@/lib/utils";

import { HomeHeading } from "./home-heading";
import { useScrub } from "./home-motion";
import { HOME_LOOK, HomePhone } from "./home-shots";
import { HomeStudioFilm } from "./home-studio-film";
import { Laptop, Phone } from "./native-screen";

/** What one admission form puts in the books. */
const ADDED: Array<{ Icon: IconComponent; body: string; title: string }> = [
  { Icon: UserPlus, body: "With their photo and ID papers", title: "Residents" },
  { Icon: Wallet, body: "Held until they move out", title: "Deposits" },
  { Icon: Receipt, body: "Billed by itself every month", title: "Rent and payments" },
  { Icon: History, body: "Brought along, never billed twice", title: "Old dues" },
];

const TRUST: Array<{ Icon: IconComponent; body: string; title: string }> = [
  { Icon: ShieldCheck, body: "Our team checks the papers before the public sees a hostel.", title: "Every hostel is verified" },
  { Icon: LockKeyhole, body: "Resident profiles are encrypted before they are saved.", title: "Personal details are encrypted" },
  { Icon: Fingerprint, body: "The app and the web open with your own PIN or fingerprint.", title: "Your PIN on every screen" },
  { Icon: ScrollText, body: "See which person changed what, and when.", title: "Every change has a name" },
  { Icon: QrCode, body: "An edited screenshot cannot pass as a payment.", title: "Receipts anyone can check" },
  { Icon: Download, body: "Statements as PDF and records for Excel, any time.", title: "Your records stay yours" },
];

function StepCard({
  body,
  children,
  flip = false,
  index,
  title,
}: {
  body: string;
  children: ReactNode;
  /** The picture on the left, the words on the right. */
  flip?: boolean;
  index: number;
  title: string;
}) {
  return (
    <li className={cn("home-step flex flex-col-reverse lg:flex-row", flip && "lg:flex-row-reverse")} style={{ "--i": index } as CSSProperties}>
      <div className="home-step-words flex flex-col p-6 sm:p-8 lg:w-[40%] lg:shrink-0 lg:justify-end lg:p-10">
        <span aria-hidden className="home-step-number mb-2 font-heading text-5xl font-extrabold leading-none tabular-nums text-foreground/15 lg:mb-auto lg:text-7xl">
          {index + 1}
        </span>
        <h3 className="type-head font-heading font-bold text-foreground">{title}</h3>
        <p className="type-body mt-3 text-muted-foreground">{body}</p>
      </div>
      <div className="relative h-[290px] flex-1 overflow-clip sm:h-[340px] lg:h-auto lg:overflow-visible">{children}</div>
    </li>
  );
}

/** The layer behind: it moves least. The phone in front moves most. */
function Back({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("home-step-back absolute overflow-hidden rounded-2xl shadow-[0_30px_60px_-30px_rgba(0,0,0,0.35)] ring-1 ring-black/5 dark:ring-white/10", className)}>
      {children}
    </div>
  );
}

const FRONT = "home-step-front absolute w-[180px] drop-shadow-2xl sm:w-[210px] lg:w-[min(15vw,27svh)]";

/**
 * Four steps, then the drop. The first card flies in from the bottom right; the row then
 * travels sideways with the scroll while the number, the words, the screen and the phone
 * inside each card move at their own speeds. In the last card our film waits in the
 * middle: it falls out, grows, and lands between the six promises of the next section.
 *
 * Here only three numbers are set, `--e` (arriving), `--p` (travelling) and `--t`
 * (falling). `globals.css` turns them into movement on a wide screen that allows motion;
 * everywhere else the cards are a row to swipe and the film is simply in its place.
 * The film is a still picture until it has landed; only then does it play.
 */
export function HomeJourney() {
  const stepsRef = useRef<HTMLElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const trustRef = useRef<HTMLElement>(null);
  const filmRef = useRef<HTMLDivElement>(null);
  const [landed, setLanded] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const arrive = useScrub(stepsRef, ["start end", "start start"]);
  const travel = useScrub(stepsRef, ["start start", "end end"]);
  const fall = useScrub(trustRef, ["start end", "start start"]);
  // From a tenth of a window before the fall, while both films lie on the same spot.
  const { scrollYProgress: drop } = useScroll({ offset: ["start 110%", "start start"], target: trustRef });

  // Where the film sits in the last card, measured against where it lands. The card may still
  // be on its way in, so its place comes from the layout, which movement does not change.
  useEffect(() => {
    const steps = stepsRef.current;
    const pin = pinRef.current;
    const slot = slotRef.current;
    const film = filmRef.current;
    if (!steps || !pin || !slot || !film) return;
    const measure = () => {
      const home = film.parentElement!.getBoundingClientRect();
      let inPin = slot.offsetHeight / 2;
      for (let at: HTMLElement | null = slot; at && at !== pin; at = at.offsetParent as HTMLElement | null) inPin += at.offsetTop;
      const fromY = steps.getBoundingClientRect().bottom - pin.offsetHeight + inPin;
      film.style.setProperty("--dx", `${window.innerWidth / 2 - (home.left + home.width / 2)}px`);
      film.style.setProperty("--dy", `${fromY - (home.top + home.height / 2)}px`);
      film.style.setProperty("--from", String(slot.offsetWidth / home.width));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(document.documentElement);
    resized.observe(slot);
    return () => resized.disconnect();
  }, []);

  // One film, two places: the picture in the card steps aside once the real one has left it.
  useMotionValueEvent(drop, "change", (now) => {
    slotRef.current?.toggleAttribute("data-left", now > 0);
    filmRef.current?.toggleAttribute("data-out", now > 0);
    setLanded(now > 0.92);
  });

  // The preview in the card stops as soon as the row moves, so the film leaves as a still.
  useMotionValueEvent(travel, "change", () => setPreviewing(false));

  return (
    <motion.div className="home-journey-scope" style={{ "--e": arrive, "--p": travel } as never}>
      <section aria-labelledby="home-steps-title" className="home-journey py-16" ref={stepsRef}>
        <div className="home-journey-pin" ref={pinRef}>
          <div className="home-journey-head mx-auto w-full max-w-[1448px] px-4 sm:px-6">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
              <h2 className="type-title font-heading font-extrabold text-foreground" id="home-steps-title">
                Four steps, and you are running on it.
              </h2>
              <Link
                className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-brand-teal px-6 text-base font-bold text-white transition hover:brightness-105 active:scale-[0.97]"
                href="/register-hostel"
              >
                Register your hostel <ArrowRight aria-hidden className="size-4" />
              </Link>
            </div>
          </div>

          <ol className="home-journey-track no-scrollbar mt-8 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 sm:scroll-px-6 sm:px-6 lg:mt-[4svh] lg:gap-6">
            <StepCard body="Create your account and name your hostel. Your portal opens straight away, so you can look around." index={0} title="Register and open your portal">
              <Back className="right-[4%] top-[9%] w-[58%] bg-white p-1">
                <Image alt="Creating an account: name, email and password" className="h-auto w-full" height={996} sizes="460px" src="/home/signup-form.webp" width={920} />
              </Back>
              <HomePhone alt="The new portal in the app: some tiles are still locked, and a card asks to complete the hostel’s KYC" className={cn(FRONT, "left-[1%] top-[24%]")} shot="start" />
            </StepCard>

            <StepCard body="Your map pin, rooms, photos and papers, then sign on the screen. Each part is saved, so you can finish later." flip index={1} title="Fill your KYC and send it">
              <div className="home-step-back absolute left-[9%] top-[9%] w-[170px] drop-shadow-xl sm:w-[200px] lg:w-[min(14vw,26svh)]">
                <HomePhone alt="Signing the service agreement on the phone" shot="sign" />
              </div>
              <HomePhone alt="The KYC list with every part done: sent, now in review" className={cn(FRONT, "right-[9%] top-[20%]")} shot="kyc" />
            </StepCard>

            <StepCard body="Our team checks your papers. Then every feature unlocks and your hostel is live with the Verified badge." index={2} title="Approved, with full access">
              <div className="home-step-back absolute left-0 top-[27%] w-[88%]">
                <Laptop alt="The hostel’s payments on the web portal" id="admin-laptop" look={HOME_LOOK} sizes="560px" />
              </div>
              <Phone
                alt="The same hostel in the app, live, with every tile open"
                className={cn(FRONT, "right-[5%] top-[30%] lg:w-[min(13vw,24svh)]")}
                id="admin-phone"
                look={HOME_LOOK}
                sizes="260px"
              />
              <div className="home-step-note absolute left-[4%] top-[7%] flex w-[min(88%,21rem)] items-center gap-3 rounded-2xl bg-background p-3 shadow-[0_24px_50px_-24px_rgba(0,0,0,0.4)] ring-1 ring-black/5 dark:ring-white/10">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-teal text-white">
                  <ShieldCheck aria-hidden className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-foreground">Your KYC is verified</span>
                  <span className="block text-sm leading-snug text-muted-foreground">Every feature of the app is open now</span>
                </span>
              </div>
            </StepCard>

            <li className="home-step relative flex flex-col items-center justify-between p-6 text-center sm:p-8 lg:p-10" style={{ "--i": 3 } as CSSProperties}>
              <span aria-hidden className="home-step-number mb-2 self-start font-heading text-5xl font-extrabold leading-none text-foreground/15 lg:absolute lg:left-10 lg:top-10 lg:text-7xl">
                4
              </span>
              <div className="home-step-words max-w-md">
                <h3 className="type-head font-heading font-bold text-foreground">Add your residents</h3>
                <p className="type-body mt-2 text-muted-foreground">
                  One clean form for each person. Their rent, dues and deposit are in the books from the first day.
                </p>
              </div>
              <div
                className="home-film-slot my-4 w-full max-w-[340px] lg:my-0 lg:w-[min(40%,42svh)] lg:max-w-none"
                onPointerMove={(event) => {
                  if (event.movementX || event.movementY) setPreviewing(true);
                }}
                onPointerLeave={() => setPreviewing(false)}
                ref={slotRef}
              >
                <HomeStudioFilm on={previewing} quiet />
              </div>
              <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-4 text-left lg:contents">
                {ADDED.map(({ Icon, body, title }, index) => (
                  <li
                    className={cn(
                      "lg:absolute lg:w-[24%]",
                      index % 2 ? "lg:right-10 lg:text-right" : "lg:left-10 lg:text-left",
                      index < 2 ? "lg:top-[38%]" : "lg:top-[67%]",
                    )}
                    key={title}
                  >
                    <Icon aria-hidden className={cn("size-6 text-brand-teal", index % 2 && "lg:ml-auto")} />
                    <h4 className="type-item mt-2 font-heading font-bold text-foreground">{title}</h4>
                    <p className="type-note mt-0.5 text-muted-foreground">{body}</p>
                  </li>
                ))}
              </ul>
            </li>
          </ol>
        </div>
      </section>

      <motion.section
        aria-labelledby="home-trust-title"
        className="home-trust home-screen py-16"
        ref={trustRef}
        style={{ "--drop": drop, "--t": fall } as never}
      >
        <div className="mx-auto w-full max-w-[1448px] px-4 sm:px-6">
          <div className="home-trust-head">
            <HomeHeading align="center" id="home-trust-title" lead="People trust you with their children." tail="We take that seriously." />
          </div>
          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:mt-[3svh] lg:grid-cols-[minmax(0,1fr)_min(46vw,72svh)_minmax(0,1fr)] lg:grid-rows-3 lg:gap-4">
            <li className="order-first sm:col-span-2 lg:col-span-1 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:self-center">
              <div className="home-film" ref={filmRef}>
                <div className="home-film-late">
                  <HomeStudioFilm on={landed} />
                </div>
              </div>
            </li>
            {TRUST.map(({ Icon, body, title }, index) => (
              <li
                className={cn(
                  "home-promise flex flex-col justify-center rounded-3xl bg-muted p-5 xl:p-6",
                  index < 3 ? "lg:col-start-1" : "lg:col-start-3",
                  ["lg:row-start-1", "lg:row-start-2", "lg:row-start-3"][index % 3],
                )}
                key={title}
                style={{ "--i": index % 3, "--side": index < 3 ? -1 : 1 } as CSSProperties}
              >
                <Icon aria-hidden className="size-6 text-brand-teal" />
                <h3 className="type-item mt-3 font-heading font-bold text-foreground">{title}</h3>
                <p className="type-body mt-1 text-muted-foreground">{body}</p>
              </li>
            ))}
          </ul>
          <p className="mx-auto mt-5 type-note max-w-3xl text-center text-muted-foreground">
            {PLATFORM_NAME} is made in Nepal by {PLATFORM_VENDOR} Technology Private Limited, a registered company with its own PAN. Read our{" "}
            <Link className="font-bold text-foreground underline underline-offset-4" href="/privacy">
              privacy policy
            </Link>{" "}
            or{" "}
            <Link className="font-bold text-foreground underline underline-offset-4" href="/contact">
              talk to us
            </Link>{" "}
            before you decide.
          </p>
        </div>
      </motion.section>
    </motion.div>
  );
}
