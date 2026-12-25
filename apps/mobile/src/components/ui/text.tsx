import { Text as RNText, type TextProps as RNTextProps } from "react-native";

import { textClasses, type TextVariant } from "@/lib/text-classes";

type TextProps = RNTextProps & {
  className?: string;
  /**
   * `null` renders with **no variant classes at all** — the caller supplies the
   * whole type treatment.
   *
   * It exists because stacking a size on top of a variant does not work and
   * fails silently. Every variant already sets a font size, and NativeWind
   * resolves two font-size utilities of equal specificity by their order in the
   * generated stylesheet, not by their order in the string — Tailwind emits
   * `text-sm` before `text-base`, so `body`'s `text-base` beats a `text-sm` the
   * call site appended. `<Button size="sm">` was rendering at 16pt for exactly
   * this reason.
   *
   * So a component that owns its own type — `<Button>` — passes `null` and
   * states all of it. A *screen* still should not: it wants an existing
   * variant, which is what the table is for.
   */
  variant?: TextVariant | null;
};

/**
 * Typography lives in the variant table (`lib/text-classes.ts`), not in call
 * sites. A screen that needs a size not listed there almost always wants an
 * existing variant instead.
 */
export function Text({ className = "", variant = "body", ...props }: TextProps) {
  return <RNText className={textClasses(variant, className)} {...props} />;
}
