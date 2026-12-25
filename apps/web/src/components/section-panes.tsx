"use client";

import { type ReactNode, useState } from "react";

import { Glyph, type GlyphName } from "@/components/glyph";
import { cn } from "@/lib/utils";

export type Section = {
  /** Left out when the page draws the sections itself (`children`). */
  content?: ReactNode;
  /** The nav mark: a glyph, or `mark` for anything else (an avatar). */
  glyph?: GlyphName;
  /** Sections of one group sit together; a hairline parts the groups. */
  group: number;
  /** A short fact at the end of the nav row. */
  hint?: string;
  id: string;
  keywords?: string;
  label: string;
  mark?: ReactNode;
  /** The content draws its own heading. */
  titled?: boolean;
};

/** One setting: what it is on the left, its control on the right. */
export function SettingRow({ children, note, title }: { children?: ReactNode; note?: string; title: string }) {
  return (
    <div className="flex flex-col gap-3 border-b border-border py-4 first:pt-0 last:border-b-0 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold">{title}</p>
        {note ? <p className="text-[12.5px] text-muted-foreground">{note}</p> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

/**
 * Two panes: search and sections on the left, the chosen one on the right.
 * A page whose sections are one form passes `chosen`, `onChoose` and `children`
 * instead of `content`, so nothing typed is lost between sections.
 */
export function SectionPanes({
  children,
  chosen: controlled,
  first = "",
  footer,
  onChoose,
  sections,
}: {
  children?: ReactNode;
  chosen?: string;
  /** The section open at the start, when a link names one. */
  first?: string;
  /** Under the nav, such as a pager. */
  footer?: ReactNode;
  onChoose?: (id: string) => void;
  sections: Section[];
}) {
  const [own, setOwn] = useState(first);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = sections.filter((section) => `${section.label} ${section.keywords ?? ""}`.toLowerCase().includes(needle));
  const active = shown.find((section) => section.id === (controlled ?? own)) ?? shown[0];
  const activeId = controlled ?? active?.id;

  return (
    <div className="flex flex-col gap-4 md:flex-row md:gap-0">
      <div className="flex shrink-0 flex-col gap-2 md:sticky md:top-4 md:min-h-[460px] md:w-60 md:self-start md:border-r md:border-border md:pr-3">
        <label className="flex h-9 items-center gap-2 rounded-lg bg-muted px-3">
          <Glyph className="size-4 shrink-0 text-muted-foreground" name="search" />
          <input
            aria-label="Search sections"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
            value={query}
          />
        </label>
        <nav aria-label="Sections" className="no-scrollbar flex gap-1 overflow-x-auto md:flex-col md:gap-0.5">
          {shown.map((section, index) => (
            <div className="shrink-0" key={section.id}>
              {index > 0 && shown[index - 1].group !== section.group ? (
                <div className="mx-2 my-2 hidden h-px bg-border md:block" />
              ) : null}
              <button
                aria-current={section.id === activeId ? "true" : undefined}
                className={cn(
                  "flex w-full items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-left text-[13.5px] font-medium transition-colors",
                  section.id === activeId
                    ? "bg-muted font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
                data-section={section.id}
                onClick={() => (onChoose ?? setOwn)(section.id)}
                type="button"
              >
                {section.mark ?? (section.glyph ? <Glyph className="size-[17px] shrink-0" name={section.glyph} /> : null)}
                <span className="min-w-0 flex-1 truncate">{section.label}</span>
                {section.hint ? <span className="text-[11.5px] font-medium text-muted-foreground">{section.hint}</span> : null}
              </button>
            </div>
          ))}
        </nav>
        {shown.length === 0 && children ? <p className="px-3 text-[12.5px] text-muted-foreground">Nothing matches that.</p> : null}
        {footer}
      </div>
      <div className="min-w-0 flex-1 md:pl-6">
        {children ?? (active ? (
          // Keyed by section, so each one fades in as it is chosen.
          <div className="animate-page-in" key={active.id}>
            {active.titled ? null : (
              <h2 className="mb-4 font-heading text-[17px] font-bold tracking-tight">{active.label}</h2>
            )}
            {active.content}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing matches that.</p>
        ))}
      </div>
    </div>
  );
}
