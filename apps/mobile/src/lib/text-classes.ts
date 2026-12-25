/**
 * The type table behind `components/ui/text.tsx`, and the one rule about its
 * colours. It lives here so Vitest can load it (see `lib/status.ts`).
 */
const VARIANTS = {
  body: { colour: "text-foreground", type: "text-base" },
  caption: { colour: "text-muted-foreground", type: "text-xs" },
  label: { colour: "text-foreground", type: "text-sm font-medium" },
  muted: { colour: "text-muted-foreground", type: "text-sm" },
  subtitle: { colour: "text-foreground", type: "text-base font-medium" },
  title: { colour: "text-foreground", type: "text-2xl font-semibold tracking-tight" },
  display: { colour: "text-foreground", type: "text-3xl font-semibold tracking-tight" },
} as const;

export type TextVariant = keyof typeof VARIANTS;

/**
 * A `text-*` class that is a colour: any that is not a size or an alignment.
 * Only an unprefixed one counts, since a `dark:` colour alone still needs the
 * variant's own in light mode.
 */
const TEXT_COLOUR =
  /(?:^|\s)text-(?!\[[\d.]|(?:xs|sm|base|lg|\d?xl|left|center|right|justify|start|end)(?![\w-]))/;

/**
 * The variant's classes, then the caller's. A colour from the caller replaces
 * the variant's: with both present NativeWind picks by stylesheet order, where
 * `text-muted-foreground` comes after `text-destructive`, so errors were grey.
 */
export function textClasses(variant: TextVariant | null, className: string): string {
  if (!variant) return className;

  const { colour, type } = VARIANTS[variant];

  return `${type} ${TEXT_COLOUR.test(className) ? "" : colour} ${className}`;
}
