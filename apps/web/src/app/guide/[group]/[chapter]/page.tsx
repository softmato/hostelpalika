import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { findGuidePage, type GuideLockedGroup, type GuideRole } from "@hostel/shared/guide/guide";

import { GuideArticle } from "@/app/_components/guide/guide-article";
import { Lock } from "@/components/icons";
import { loadGuide } from "@/lib/guide-access";
import { loadGuideHostels } from "@/lib/guide-hostels";

type Params = Promise<{ chapter: string; group: string }>;

/** The chapter in the reader's own guide, or the locked part it sits in. */
async function lookUp(group: string, chapter: string) {
  const payload = await loadGuide();
  const found = payload ? findGuidePage(payload.guide, group, chapter) : null;
  const locked = payload?.locked.find((g) => g.slug === group) ?? null;
  return { found, locked, payload };
}

const WHO: Record<GuideRole, string> = {
  cook: "cooks",
  guardian: "guardians",
  owner: "hostel owners",
  resident: "residents",
  visitor: "visitors",
  warden: "wardens",
};

/** A part this reader may not open (a link someone sent them): who it is for, and the way to their own. No words from it. */
function Locked({ locked }: { locked: GuideLockedGroup }) {
  const who = locked.audience.map((r) => WHO[r]);
  const list = who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who.at(-1)}` : who[0];
  return (
    <div className="px-4 py-16 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-md rounded-2xl border border-border p-8 text-center">
        <span className="mx-auto flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Lock aria-hidden className="size-5" />
        </span>
        <h1 className="mt-4 font-heading text-xl font-bold text-foreground">This part is for {list}</h1>
        <Link
          className="mt-6 inline-flex h-10 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          href="/guide"
        >
          Open your guide
        </Link>
      </div>
    </div>
  );
}

function Unavailable() {
  return (
    <p className="px-4 py-16 text-center text-sm text-muted-foreground sm:px-8">
      The guide could not be loaded. Try again in a minute.
    </p>
  );
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { chapter, group } = await params;
  const { found } = await lookUp(group, chapter);
  return { title: `${found?.chapter.title ?? "Chapter"} · Guide` };
}

export default async function GuideChapterPage({ params }: { params: Params }) {
  const { chapter, group } = await params;
  const { found, locked, payload } = await lookUp(group, chapter);
  if (!payload) return <Unavailable />;
  if (!found && locked) return <Locked locked={locked} />;
  if (!found) notFound();

  const hostels = await loadGuideHostels();

  return <GuideArticle guide={payload.guide} hostels={hostels} href={found.href} updatedAt={payload.updatedAt} />;
}
