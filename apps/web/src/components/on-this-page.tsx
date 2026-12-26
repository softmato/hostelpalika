import { cn } from "@/lib/utils";

/** The anchor for a heading: letters and numbers of any script, joined by dashes. */
export function sectionId(title: string) {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

/**
 * The list of sections beside a long page. It fills the side of a wide screen so
 * the words can keep a line that is easy to read, and stays in view while they
 * scroll. Hidden below `lg`, where there is no side to fill.
 */
export function OnThisPage({ className, titles }: { className?: string; titles: string[] }) {
  if (titles.length < 2) return null;

  return (
    <nav
      aria-label="On this page"
      className={cn("hidden self-start lg:sticky lg:top-24 lg:block", className)}
    >
      <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">On this page</p>
      <ul className="mt-3 border-l border-border">
        {titles.map((title) => (
          <li key={title}>
            <a
              className="-ml-px block border-l-2 border-transparent py-1.5 pl-4 text-sm font-medium leading-snug text-muted-foreground transition hover:border-primary hover:text-primary"
              href={`#${sectionId(title)}`}
            >
              {title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
