import { Kalam } from "next/font/google";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { ArrowRight } from "@/components/icons";
import { cn } from "@/lib/utils";

import { HomeHeading } from "./home-heading";
import { HomePhone } from "./home-shots";

/** The ink in the register book. */
const ink = Kalam({ preload: false, subsets: ["latin"], weight: "400" });

const PROMISE =
  "Every name, every bed and every rupee you write by hand goes into the app once. From then on it adds itself up, reminds people on its own and is never lost with a torn page.";

/** The same four people, in the same order, as the phone beside the book (`phone-dues.webp`). */
const LINES = [
  ["Suman Rai", "11,655"],
  ["Aarav Sherestha", "11,000"],
  ["Nischal Adhikari", "11,000"],
  ["Roshan KC", "11,000"],
];

/** Everything on the stage is in `cqw`: 100 is its width. The page and the phone's rows are measured, not guessed. */
const PAGE = { height: 68, left: 2, top: 7, width: 50 };
const PHONE = { left: 62, top: 8, width: 36 };
const LINE = { left: 11, step: 9, top: 26.5, width: 37 };
const ROW = { height: 6.5, left: 64.6, name: 70.6, step: 7.46, top: 38.1, width: 30.8 };

const cqw = (value: number) => `${value}cqw`;
const turn = (index: number, more: CSSProperties = {}) => ({ "--i": index, ...more }) as CSSProperties;

/** The cover, the pages under this one, and the page itself. */
function RegisterPage() {
  return (
    <>
      <span className="absolute -inset-[1.6cqw] rounded-[1.6cqw] bg-neutral-900 shadow-[0_5cqw_9cqw_-4cqw_rgba(0,0,0,0.6)]" />
      <span className="absolute inset-0 translate-x-[0.9cqw] translate-y-[0.7cqw] rounded-[0.8cqw] bg-neutral-300" />
      <span className="absolute inset-0 translate-x-[0.45cqw] translate-y-[0.35cqw] rounded-[0.8cqw] bg-neutral-200" />
      <div className="absolute inset-0 overflow-hidden rounded-[0.8cqw] bg-[#fbfaf5] text-[#26324a]">
        <span className="absolute inset-x-0 bottom-0 top-[14.5cqw] bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_4.35cqw,#cfd6d2_4.35cqw,#cfd6d2_4.5cqw)]" />
        <span className="absolute inset-y-0 left-[6.6cqw] w-px bg-[#d9a3a3]" />
        <span className="absolute inset-y-0 left-0 w-[4cqw] bg-gradient-to-r from-black/15 to-transparent" />
        <p className="absolute left-[9cqw] top-[4.6cqw] text-[3.7cqw] leading-none">Mangsir rent</p>
        <p className="absolute right-[3cqw] top-[5.2cqw] text-[2.4cqw] leading-none opacity-70">2083</p>
        <p className="absolute left-[9cqw] top-[56.5cqw] text-[3cqw] leading-none">Total</p>
        <p className="absolute right-[4cqw] top-[56cqw] text-[3.6cqw] leading-none">?</p>
      </div>
    </>
  );
}

/** The same month in a spreadsheet: letters above, numbers beside, and a total that broke. */
function Sheet() {
  return (
    <div className="absolute inset-0 overflow-hidden rounded-[1.2cqw] bg-white text-neutral-700 shadow-[0_5cqw_9cqw_-4cqw_rgba(0,0,0,0.5)] ring-1 ring-black/15">
      <p className="flex h-[6cqw] items-center bg-[#1d6f42] px-[2cqw] text-[2.3cqw] font-semibold leading-none text-white">Rent Mangsir 2083 final (2).xlsx</p>
      <span className="absolute inset-x-0 bottom-0 top-[6cqw] bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_4.35cqw,#dcdfdd_4.35cqw,#dcdfdd_4.5cqw)]" />
      <span className="absolute bottom-0 left-0 top-[6cqw] w-[5cqw] border-r border-[#c9cdcb] bg-[#f3f4f3]/80" />
      <span className="absolute bottom-0 left-[33cqw] top-[6cqw] w-px bg-[#dcdfdd]" />
      <p className="absolute inset-x-0 top-[6cqw] flex h-[4.4cqw] items-center border-b border-[#c9cdcb] bg-[#f3f4f3] text-[2cqw] leading-none text-neutral-500">
        <span className="ml-[18cqw]">A</span>
        <span className="absolute left-[41cqw]">B</span>
      </p>
      {Array.from({ length: 12 }, (_, index) => (
        <span className="absolute left-[1.6cqw] text-[1.8cqw] leading-none text-neutral-400" key={index} style={{ top: cqw(11.8 + index * 4.5) }}>
          {index + 1}
        </span>
      ))}
      <p className="absolute left-[9cqw] top-[56.1cqw] text-[2.6cqw] font-bold leading-none">Total</p>
      <p className="absolute right-[2.5cqw] top-[56.1cqw] text-[2.6cqw] font-bold leading-none text-red-600">#REF!</p>
    </div>
  );
}

/** The register page, or the spreadsheet, empties line by line, and each line lands in the app. */
function BookToApp({ sheet }: { sheet: boolean }) {
  return (
    <div aria-hidden className={cn("home-book-stage w-full", sheet ? "tabular-nums" : ink.className)}>
      <div
        className="home-book-page absolute"
        style={{ height: cqw(PAGE.height), left: cqw(PAGE.left), rotate: "-7deg", top: cqw(PAGE.top), width: cqw(PAGE.width) }}
      >
        {sheet ? <Sheet /> : <RegisterPage />}
        {LINES.map(([name, amount], index) => (
          <p
            className="home-book-ink absolute flex justify-between whitespace-nowrap text-[2.9cqw] leading-none text-[#26324a]"
            key={name}
            style={turn(index, {
              left: cqw(LINE.left - PAGE.left),
              top: cqw(LINE.top - PAGE.top + index * LINE.step),
              width: cqw(LINE.width),
            })}
          >
            <span>{name}</span>
            <span>{amount}</span>
            <span
              className="home-book-strike absolute inset-x-0 top-[38%] h-[0.35cqw] rounded-full bg-[#26324a]"
              style={turn(index)}
            />
          </p>
        ))}
      </div>

      <div className="home-book-phone absolute" style={{ left: cqw(PHONE.left), top: cqw(PHONE.top), width: cqw(PHONE.width) }}>
        <HomePhone alt="" shot="dues" sizes="(min-width: 1024px) 300px, 40vw" />
        {LINES.map(([name], index) => (
          <span
            className="home-book-cover absolute rounded-[1.1cqw] border border-neutral-200 bg-white"
            key={name}
            style={turn(index, {
              height: cqw(ROW.height),
              left: cqw(ROW.left - PHONE.left),
              top: cqw(ROW.top - PHONE.top + index * ROW.step),
              width: cqw(ROW.width),
            })}
          />
        ))}
      </div>

      {/* The line on its way: it leaves at the page’s slant and size, and lands at the phone’s. */}
      {LINES.map(([name, amount], index) => (
        <p
          className="home-book-line absolute whitespace-nowrap text-[2.9cqw] leading-none text-[#26324a]"
          key={name}
          style={turn(index, {
            "--dx": cqw(ROW.name - LINE.left),
            "--dy": cqw(ROW.top + 1.7 - LINE.top + index * (ROW.step - LINE.step)),
            left: cqw(LINE.left),
            top: cqw(LINE.top + index * LINE.step),
            transformOrigin: `${cqw(PAGE.left + PAGE.width / 2 - LINE.left)} ${cqw(PAGE.top + PAGE.height / 2 - LINE.top - index * LINE.step)}`,
            width: cqw(LINE.width),
          } as CSSProperties)}
        >
          <span className="home-book-line-text -mx-[1.4cqw] -my-[1cqw] flex origin-top-left justify-between rounded-[0.8cqw] bg-[#fffdf4] px-[1.4cqw] py-[1cqw] shadow-[0_1.4cqw_3cqw_-1cqw_rgba(0,0,0,0.45)]" style={turn(index)}>
            <span>{name}</span>
            <span>{amount}</span>
          </span>
        </p>
      ))}
    </div>
  );
}

/**
 * Scrolling moves the lines of the register book, or of the spreadsheet, into the app while the
 * words beside it fill in. All of it is CSS on the scroll position (`.home-book` in `globals.css`).
 */
export function RegisterToApp({ children, heading, labelledBy, sheet = false, words }: { children?: ReactNode; heading: ReactNode; labelledBy: string; sheet?: boolean; words: string }) {
  return (
    <section aria-labelledby={labelledBy} className="home-screen !block !p-0">
      <div className="home-book">
        <div className="home-book-pin flex items-center pb-8 pt-20 lg:pt-16">
          <div className="mx-auto grid w-full max-w-[1448px] gap-x-16 gap-y-5 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center">
            <div className="contents lg:block">
              {heading}
              <p className="type-head order-3 max-w-xl font-semibold text-foreground [text-wrap:pretty] lg:mt-7 lg:leading-[1.32]">
                {words.split(" ").map((word, index) => (
                  <span className="home-word" key={index} style={turn(index)}>
                    {word}{" "}
                  </span>
                ))}
              </p>
              {children}
            </div>
            <BookToApp sheet={sheet} />
          </div>
        </div>
      </div>
    </section>
  );
}

export function HomeGettingStarted() {
  return (
    <RegisterToApp
      heading={<HomeHeading align="stack" id="home-start-title" lead="Still on a register book?" tail="Start here." />}
      labelledBy="home-start-title"
      words={PROMISE}
    >
      <Link
        className="order-4 inline-flex min-h-11 w-fit items-center type-body gap-1.5 font-bold text-foreground underline-offset-4 hover:underline lg:mt-6"
        href="/vs/paper-register"
      >
        Register book and software, compared <ArrowRight aria-hidden className="size-4" />
      </Link>
    </RegisterToApp>
  );
}
