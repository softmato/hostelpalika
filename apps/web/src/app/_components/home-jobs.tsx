import Image from "next/image";
import type { CSSProperties } from "react";

import { HomeHeading } from "./home-heading";
import { HOME_LOOK, type HomePhoneShot } from "./home-shots";
import { NativeScreen } from "./native-screen";

const JOBS: Array<{ alt: string; label: string; shot: "home" | HomePhoneShot }> = [
  { alt: "Collecting this month’s rent from one resident, in cash or online", label: "Collect rent", shot: "collect" },
  { alt: "The month of Mangsir, with everyone who still owes rent", label: "Monthly dues", shot: "dues" },
  { alt: "The owner’s home screen: the balance, what came in this month and what is still due", label: "Everything at a glance", shot: "home" },
  { alt: "The month’s expenses by category, and what is left", label: "Expenses", shot: "expenses" },
  { alt: "The statement, with the running balance after each line", label: "Statement", shot: "statement" },
];

/** Five daily jobs. The screens lie back like a wall, and scrolling stands them up (`.home-jobs` in `globals.css`). */
export function HomeJobs() {
  return (
    <section aria-labelledby="home-jobs-title" className="home-screen home-jobs py-16 lg:pb-8">
      <HomeHeading align="center" className="px-4" id="home-jobs-title" lead="Pick any job." tail="Here is its screen." />
      <ul className="home-jobs-wall no-scrollbar mt-8 lg:mt-[4svh]">
        {JOBS.map(({ alt, label, shot }, index) => (
          <li className="home-job group" key={shot} style={{ "--i": index - 2 } as CSSProperties}>
            <div className="overflow-hidden rounded-[1.75rem] bg-neutral-100 shadow-[0_40px_60px_-30px_rgb(0_0_0/0.5)] ring-1 ring-black/10 transition duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] dark:ring-white/15 lg:group-hover:-translate-y-3 lg:group-hover:scale-[1.03] motion-reduce:transition-none">
              {shot === "home" ? (
                <NativeScreen alt={alt} id="admin-phone" look={HOME_LOOK} sizes="(min-width: 1024px) 240px, 62vw" />
              ) : (
                <Image alt={alt} className="h-auto w-full" height={1404} sizes="(min-width: 1024px) 240px, 62vw" src={`/home/phone-${shot}.webp`} width={720} />
              )}
            </div>
            <p className="type-item mt-4 whitespace-nowrap text-center font-bold text-foreground transition-colors lg:group-hover:text-brand-teal">{label}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
