"use client";

import { AnimatePresence, MotionConfig, motion, useInView } from "framer-motion";
import Image from "next/image";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { Bell, Check, CreditCard, HandCoins, Image as Photo, QrCode, Receipt, Scale, ScanSearch } from "@/components/icons";
import type { IconComponent } from "@/components/icons";
import { cn } from "@/lib/utils";

import { HomeHeading } from "./home-heading";
import { HomePhone, type HomePhoneShot } from "./home-shots";

type Step = { Icon: IconComponent; body: string; tag: string; title: string };

const STEPS: Step[] = [
  {
    Icon: Receipt,
    body: "Every Nepali month, each resident’s rent bill is made for you. Khata is added to it.",
    tag: "Every month",
    title: "Automatic monthly billing",
  },
  {
    Icon: Bell,
    body: "Residents are reminded before the due day and on it. You never make the awkward call.",
    tag: "Before the due day",
    title: "Automatic rent reminders",
  },
  {
    Icon: CreditCard,
    body: "They tap Pay and choose their bank. The rent goes straight to your bank account and the bill turns paid by itself.",
    tag: "Fonepay",
    title: "Online rent payment",
  },
  {
    Icon: HandCoins,
    body: "Your warden takes cash or shows your QR, and saves it from the app or the web. The receipt goes out at once.",
    tag: "App and web",
    title: "Cash and QR at the desk",
  },
  {
    Icon: ScanSearch,
    body: "Who was paid, how much and the reference are read from the screenshot. Anything that does not match is flagged.",
    tag: "eSewa, Khalti, bank",
    title: "Payment screenshot check",
  },
  {
    Icon: Scale,
    body: "The bill closes, the receipt goes out and your statement shows the new balance. Nobody writes it twice.",
    tag: "Debit, credit, balance",
    title: "Automatic accounts",
  },
];

/** Bank apps that pay a Fonepay checkout. */
const BANKS: Array<[file: string, name: string]> = [
  ["fonepay", "Fonepay"],
  ["nabil", "Nabil Bank"],
  ["global-ime", "Global IME Bank"],
  ["nic-asia", "NIC Asia Bank"],
  ["himalayan", "Himalayan Bank"],
  ["everest", "Everest Bank"],
  ["siddhartha", "Siddhartha Bank"],
  ["nmb", "NMB Bank"],
  ["kumari", "Kumari Bank"],
  ["prabhu", "Prabhu Bank"],
  ["sanima", "Sanima Bank"],
  ["machhapuchchhre", "Machhapuchchhre Bank"],
  ["laxmi-sunrise", "Laxmi Sunrise Bank"],
  ["citizens", "Citizens Bank"],
  ["prime-commercial", "Prime Commercial Bank"],
  ["nepal-investment-mega", "Nepal Investment Mega Bank"],
  ["agricultural-development", "Agricultural Development Bank"],
  ["nepal-bank", "Nepal Bank"],
];

/** One chip. Every two seconds the bank in it rolls up and the next one follows. */
function BankChip({ on }: { on: boolean }) {
  const [now, setNow] = useState(0);
  const held = useRef(false);

  useEffect(() => {
    if (!on || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      if (!held.current) setNow((bank) => (bank + 1) % BANKS.length);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [on]);

  const roll = (index: number) =>
    cn(
      "absolute inset-0 flex items-center transition-[translate,opacity,filter] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]",
      index === now
        ? "opacity-100"
        : index === (now + BANKS.length - 1) % BANKS.length
          ? "-translate-y-full opacity-0 blur-[2px]"
          : "translate-y-full opacity-0 blur-[2px]",
    );

  return (
    <div
      aria-label={`Residents can pay from ${BANKS.slice(1, 5).map(([, name]) => name).join(", ")} and other bank apps`}
      className="mt-4 flex w-full max-w-[21rem] items-center gap-3.5 rounded-2xl border border-border bg-background p-2.5 pr-5"
      onPointerEnter={() => (held.current = true)}
      onPointerLeave={() => (held.current = false)}
      role="img"
    >
      <span className="relative size-11 shrink-0 overflow-hidden rounded-xl bg-white ring-1 ring-black/10">
        {BANKS.map(([file], index) => (
          <span className={cn(roll(index), "justify-center p-1.5")} key={file}>
            <Image alt="" className="max-h-full w-auto object-contain" height={32} src={`/payment-logos/${file}.png`} width={32} />
          </span>
        ))}
      </span>
      <span className="min-w-0 flex-1">
        <span className="relative block h-6 overflow-hidden">
          {BANKS.map(([file, name], index) => (
            <span className={cn(roll(index), "truncate text-base font-bold text-foreground")} key={file}>
              {name}
            </span>
          ))}
        </span>
        <span className="block text-sm leading-snug text-muted-foreground">Pay from any bank app</span>
      </span>
    </div>
  );
}

const STATUS = [
  { className: "bg-muted text-muted-foreground", label: "Unpaid" },
  { className: "bg-warning/15 text-foreground", label: "Due in 3 days" },
  { className: "bg-brand-teal/10 text-brand-teal", label: "Paying online" },
  { className: "bg-brand-teal/10 text-brand-teal", label: "At the desk" },
  { className: "bg-brand-teal/10 text-brand-teal", label: "Proof matches" },
  { className: "bg-brand-teal text-white", label: "Paid" },
];

/** The real screen beside the bill at the steps that have one. */
const SCREENS: Partial<Record<number, HomePhoneShot>> = { 2: "checkout", 3: "collect", 5: "statement" };
const ONLINE = 2;
const PROOF = 4;
const PAID = 5;

const CHECKS = ["Paid to your account", "Amount matches the bill", "Reference matches"];

const SPRING = { bounce: 0.22, duration: 0.7, type: "spring" } as const;

/** One bill, six moments. It never leaves the stage; each step happens to it. */
function RentStage({ step }: { step: number }) {
  // Online, the payment finishes while you watch: bank list, one tap, paid.
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (step !== ONLINE) return;
    const timer = window.setTimeout(() => setLanded(true), 1900);
    return () => {
      window.clearTimeout(timer);
      setLanded(false);
    };
  }, [step]);
  const paidOnline = step === ONLINE && landed;
  const paid = step === PAID || paidOnline;
  const status = paid ? STATUS[PAID] : STATUS[step];
  const screen = SCREENS[step];
  const aside = step === PROOF || Boolean(screen);

  return (
    <div
      aria-hidden
      className="relative flex h-[330px] w-full items-center justify-center overflow-hidden rounded-[2rem] bg-muted sm:h-[400px] lg:h-[min(66svh,600px)]"
    >
      {/* The money, on the owner’s side, the moment it lands. */}
      <motion.div
        animate={paidOnline ? { opacity: 1, y: 0 } : { opacity: 0, y: -40 }}
        className="absolute left-4 top-4 z-10 flex items-center gap-3 rounded-2xl border border-border bg-card p-3 pr-5 shadow-[0_18px_44px_-18px_rgba(0,0,0,0.4)] sm:left-6 sm:top-6"
        initial={false}
        transition={{ ...SPRING, delay: paidOnline ? 0.35 : 0 }}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-teal text-white">
          <Check className="size-5" />
        </span>
        <span>
          <span className="block text-sm font-bold text-foreground">NPR 11,000 received</span>
          <span className="block text-xs text-muted-foreground">Room 103 paid online</span>
        </span>
      </motion.div>

      <div className="absolute inset-0 bg-[radial-gradient(color-mix(in_srgb,var(--foreground)_16%,transparent)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:radial-gradient(closest-side,#000,transparent)]" />

      {/* On a phone the bill and the app only fit side by side a size smaller. */}
      <div
        className={cn(
          "relative w-[272px] transition-transform duration-500 motion-reduce:transition-none sm:w-[320px] sm:translate-x-0 sm:scale-100 lg:scale-[1.15]",
          screen ? "translate-x-6 scale-[0.76]" : "scale-[0.88]",
        )}
      >
        {/* The bill */}
        <motion.div
          animate={{ rotate: aside ? -3 : 0, scale: screen ? 0.9 : 1, x: screen ? "-44%" : aside ? -34 : 0 }}
          className="relative rounded-2xl border border-border bg-card p-5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.35)]"
          initial={false}
          transition={SPRING}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-base font-extrabold text-foreground">Rent bill</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Education Light Hostel</p>
              <p className="text-xs text-muted-foreground">Mangsir 2083, Room 103</p>
            </div>
            <span className="relative inline-grid overflow-hidden">
              <AnimatePresence initial={false} mode="popLayout">
                <motion.span
                  animate={{ opacity: 1, y: 0 }}
                  className={cn("whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold", status.className)}
                  exit={{ opacity: 0, y: -14 }}
                  initial={{ opacity: 0, y: 14 }}
                  key={status.label}
                  transition={{ duration: 0.28 }}
                >
                  {status.label}
                </motion.span>
              </AnimatePresence>
            </span>
          </div>

          <dl className="mt-5 space-y-3 text-sm">
            {[
              ["Double sharing room", "10,760"],
              ["Khata, extra milk", "240"],
            ].map(([label, amount]) => (
              <div className="flex justify-between gap-4" key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-semibold tabular-nums text-foreground">{amount}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 border-t border-dashed border-border pt-3">
              <dt className="font-bold text-foreground">{paid ? "Left to pay" : "To pay"}</dt>
              <dd className="relative overflow-hidden text-xl font-extrabold tabular-nums text-foreground">
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.span
                    animate={{ y: 0 }}
                    className="block"
                    exit={{ y: "-110%" }}
                    initial={{ y: "110%" }}
                    key={paid ? "paid" : "due"}
                    transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  >
                    {paid ? "NPR 0" : "NPR 11,000"}
                  </motion.span>
                </AnimatePresence>
              </dd>
            </div>
          </dl>

          {/* The receipt line opens under the total once it is paid. */}
          <motion.div
            animate={{ gridTemplateRows: paid ? "1fr" : "0fr", opacity: paid ? 1 : 0 }}
            className="grid"
            initial={false}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="mt-4 flex items-center gap-3 rounded-xl bg-brand-teal-soft p-3">
                <QrCode className="size-9 shrink-0 text-brand-teal" />
                <div>
                  <p className="text-xs font-bold text-foreground">Receipt with a check code</p>
                  <p className="text-xs text-muted-foreground">Sent to the resident</p>
                </div>
              </div>
            </div>
          </motion.div>

          <motion.span
            animate={paid ? { opacity: 1, rotate: -8, scale: 1 } : { opacity: 0, rotate: 8, scale: 2.1 }}
            className="absolute -bottom-7 left-6 rounded-xl border-[3px] border-brand-teal bg-card px-4 py-1.5 text-lg font-extrabold uppercase tracking-widest text-brand-teal"
            initial={false}
            transition={paid ? { bounce: 0.4, delay: 0.3, duration: 0.5, type: "spring" } : { duration: 0.15 }}
          >
            Paid
          </motion.span>
        </motion.div>

        {/* The reminder drops in from the top, like a phone’s shade. */}
        <motion.div
          animate={step === 1 ? { opacity: 1, scale: 1, y: 0 } : { opacity: 0, scale: 0.92, y: -48 }}
          className="absolute -top-16 left-1/2 w-[300px] -translate-x-1/2"
          initial={false}
          transition={SPRING}
        >
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-[0_18px_44px_-18px_rgba(0,0,0,0.4)]">
            <motion.span
              animate={step === 1 ? { rotate: [0, -16, 14, -9, 6, 0] } : { rotate: 0 }}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-teal text-white"
              transition={{ delay: 0.35, duration: 0.7 }}
            >
              <Bell className="size-5" />
            </motion.span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-foreground">Mangsir rent is due in 3 days</p>
              <p className="text-xs text-muted-foreground">NPR 11,000. Tap to pay.</p>
            </div>
          </div>
        </motion.div>

        {/* The payment screenshot arrives, is read, then becomes the receipt. */}
        <motion.div
          animate={
            step === PROOF
              ? { opacity: 1, rotate: 4, scale: 1, x: 0 }
              : { opacity: 0, rotate: 12, scale: 0.9, x: step > PROOF ? 0 : 110 }
          }
          className="absolute -bottom-14 -right-12 w-[210px] sm:-right-20"
          initial={false}
          transition={SPRING}
        >
          <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-4 shadow-[0_24px_54px_-20px_rgba(0,0,0,0.4)]">
            <div className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-lg bg-brand-teal-soft text-brand-teal">
                <Photo className="size-4" />
              </span>
              <p className="text-xs font-bold text-foreground">Payment screenshot</p>
            </div>
            <ul className="mt-3 space-y-2">
              {CHECKS.map((check, index) => (
                <li className="flex items-center gap-2 text-xs font-semibold text-foreground" key={check}>
                  <span className="relative size-4 shrink-0 rounded-full border border-brand-teal/40">
                    <motion.span
                      animate={{ scale: step === PROOF ? 1 : 0 }}
                      className="absolute -inset-px flex items-center justify-center rounded-full bg-brand-teal text-white"
                      initial={false}
                      transition={{ bounce: 0.45, delay: step === PROOF ? 0.55 + index * 0.28 : 0, duration: 0.4, type: "spring" }}
                    >
                      <Check className="size-3" />
                    </motion.span>
                  </span>
                  {check}
                </li>
              ))}
            </ul>
            {step === PROOF ? (
              <motion.span
                animate={{ opacity: [0, 1, 1, 0], y: ["0%", "0%", "520%", "520%"] }}
                className="absolute inset-x-0 top-0 h-8 border-b-2 border-brand-teal bg-gradient-to-b from-transparent to-brand-teal/20"
                initial={{ opacity: 0 }}
                transition={{ delay: 0.25, duration: 1.3, times: [0, 0.08, 0.92, 1] }}
              />
            ) : null}
          </div>
        </motion.div>

        {/* The app itself, for the steps that happen in it: every screen is mounted, one is up. */}
        {Object.entries(SCREENS).map(([at, shot]) => {
          const on = Number(at) === step;
          return (
            <motion.div
              animate={on ? { opacity: 1, rotate: 3, y: 0 } : { opacity: 0, rotate: 8, y: Number(at) > step ? 160 : -60 }}
              className="absolute -right-10 top-1/2 w-[168px] sm:-right-20 sm:w-[206px] lg:w-[220px]"
              initial={false}
              key={at}
              style={{ translateY: "-50%" }}
              transition={SPRING}
            >
              <HomePhone alt="" shot={shot!} sizes="260px" />
              {Number(at) === ONLINE ? (
                <>
                  {/* The finger on the bank, then the same screen once Fonepay has answered. */}
                  <motion.span
                    animate={on && !landed ? { opacity: [0, 0, 1, 1, 0], scale: [1.8, 1.8, 1, 0.7, 1.5] } : { opacity: 0 }}
                    className="absolute left-[24%] top-[42.5%] size-9 rounded-full border-2 border-brand-teal bg-brand-teal/25"
                    transition={{ duration: 1.9, times: [0, 0.4, 0.62, 0.8, 1] }}
                  />
                  <motion.div
                    animate={{ opacity: paidOnline ? 1 : 0 }}
                    className="absolute inset-0"
                    initial={false}
                    transition={{ duration: 0.3 }}
                  >
                    <HomePhone alt="" shot="paid" sizes="260px" />
                  </motion.div>
                </>
              ) : null}
            </motion.div>
          );
        })}
      </div>

      <p className="absolute bottom-4 left-6 type-note text-muted-foreground">Real app screens, with an example bill</p>
    </div>
  );
}

/**
 * Rent in six moments. The page scrolls past as it likes: the open step counts down and hands
 * over to the next (`.home-tick` in `globals.css`; its end is the only clock). It waits under
 * the mouse, under keyboard focus and off the screen, and stops for good once a step is chosen.
 */
export function HomeRentStory() {
  const [step, setStep] = useState(0);
  const [chosen, setChosen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const near = useInView(ref, { amount: 0.4 });

  const choose = (index: number) => {
    setChosen(true);
    setStep(index);
  };
  const tick = (index: number, className: string) => (
    <span
      aria-hidden
      className={cn("home-tick absolute left-0 bg-foreground", className)}
      data-held={near ? undefined : ""}
      onAnimationEnd={() => setStep((index + 1) % STEPS.length)}
      style={{ "--for": index === ONLINE ? "7s" : "4.5s" } as CSSProperties}
    />
  );

  return (
    <section aria-labelledby="home-rent-title" className="home-screen py-16" ref={ref}>
      <MotionConfig reducedMotion="user">
        <div className="mx-auto grid w-full max-w-[1448px] gap-5 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] lg:items-center lg:gap-16">
          {/* As tall as the step with the bank chip, so nothing moves when it opens. */}
          <div className="contents lg:block lg:min-h-[max(549px,calc(152px+57.5svh))]">
            <HomeHeading align="stack" id="home-rent-title" lead="Automatic rent collection," tail="every month." />
            <ol className="order-4 max-lg:grid lg:mt-[3svh]">
              {STEPS.map(({ Icon, body, tag, title }, index) => {
                const on = index === step;
                return (
                  <li
                    aria-current={on ? "step" : undefined}
                    className={cn("home-row home-ticking relative max-lg:[grid-area:1/1] lg:border-t lg:border-border lg:last:border-b", !on && "max-lg:invisible")}
                    key={title}
                    style={{ "--i": index } as CSSProperties}
                  >
                    {on && !chosen ? tick(index, "-top-px hidden h-0.5 w-full lg:block") : null}
                    <h3>
                      <button
                        className="group flex w-full cursor-pointer items-center gap-4 rounded-lg py-[clamp(0.45rem,1.35svh,0.95rem)] text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-teal"
                        aria-expanded={on}
                        onClick={() => choose(index)}
                        type="button"
                      >
                        <Icon
                          aria-hidden
                          className={cn("size-6 shrink-0 transition-colors duration-300", on ? "text-brand-teal" : "text-muted-foreground")}
                        />
                        <span
                          className={cn(
                            "type-card font-heading font-bold transition-colors duration-300 group-hover:text-foreground",
                            on ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {title}
                        </span>
                        <span className="type-note ml-auto hidden font-sans font-normal tracking-normal text-muted-foreground sm:block">{tag}</span>
                      </button>
                    </h3>
                    <div
                      className={cn(
                        "grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
                        on ? "grid-rows-[1fr] opacity-100" : "grid-rows-[1fr] opacity-0 lg:grid-rows-[0fr]",
                      )}
                      inert={!on}
                    >
                      <div className="min-h-0 overflow-hidden">
                        <div className="pb-4 lg:pl-10">
                          <p className="type-lead max-w-lg text-muted-foreground">{body}</p>
                          {index === ONLINE ? <BankChip on={on} /> : null}
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
            {/* On a phone one step shows at a time; the bars are the other five. */}
            <div className="order-3 -mb-6 flex gap-1.5 lg:hidden">
              {STEPS.map(({ title }, index) => (
                <button
                  aria-label={title}
                  aria-pressed={index === step}
                  className="group h-11 flex-1 cursor-pointer outline-none"
                  key={title}
                  onClick={() => choose(index)}
                  type="button"
                >
                  <span
                    className={cn(
                      "relative block h-1 overflow-hidden rounded-full group-focus-visible:ring-2 group-focus-visible:ring-brand-teal",
                      index < step || (index === step && chosen) ? "bg-foreground" : "bg-border",
                    )}
                  >
                    {index === step && !chosen ? tick(index, "inset-y-0 w-full rounded-full") : null}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="home-wipe order-2">
            <RentStage step={step} />
          </div>
        </div>
      </MotionConfig>
    </section>
  );
}
