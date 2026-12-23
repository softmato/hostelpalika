import { DEFAULT_HOSTEL_THEME, hostelTheme } from "@hostel/brand/themes";
import { vars } from "nativewind";

import { type ColorScheme, type RoleAccentKey, adminHero, palette, roleAccent } from "@/constants/theme";
import { CLIENT } from "@/lib/client-brand";

/**
 * Custom Branding themes in the app: the hostel's accent in place of the
 * platform green. The id comes from `GET /account/branding` (kept in
 * `ui.hostelTheme`); the platform green changes nothing. Cached per scheme and
 * id so every `useAppTheme()` caller gets the same object back.
 */
const isDefault = (id?: string | null) => hostelTheme(id).id === DEFAULT_HOSTEL_THEME;

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(" ");

const palettes = new Map<string, (typeof palette)[ColorScheme]>();
const variables = new Map<string, ReturnType<typeof vars>>();

/** `palette[scheme]` with the theme's accent. */
export function themedPalette(scheme: ColorScheme, id?: string | null) {
  if (isDefault(id)) return palette[scheme];
  const key = `${scheme}:${id}`;
  let colors = palettes.get(key);
  if (!colors) {
    const shades = hostelTheme(id);
    const accent = scheme === "dark" ? shades.dark.accent : shades.light.accent;
    colors = {
      ...palette[scheme],
      brand: accent,
      brandSoft: shades[scheme].soft,
      primary: accent,
      primaryForeground: scheme === "dark" ? shades.dark.on : palette.light.primaryForeground,
    } as unknown as (typeof palette)[ColorScheme];
    palettes.set(key, colors);
  }
  return colors;
}

/** The NativeWind variables (`global.css`) the theme overrides, for a root `style`. Undefined for the platform green. */
export function themeVars(scheme: ColorScheme, id?: string | null) {
  if (isDefault(id)) return undefined;
  const key = `${scheme}:${id}`;
  let style = variables.get(key);
  if (!style) {
    const shades = hostelTheme(id);
    const accent = rgb(shades[scheme].accent);
    const soft = rgb(shades[scheme].soft);
    style = vars({
      "--brand": accent,
      "--brand-soft": soft,
      "--primary": accent,
      ...(scheme === "dark" ? { "--primary-foreground": rgb(shades.dark.on) } : {}),
      "--ring": accent,
      "--role-admin": accent,
      "--role-admin-soft": soft,
      "--role-resident": accent,
      "--role-resident-soft": soft,
    });
    variables.set(key, style);
  }
  return style;
}

/** The admin Home hero stops. */
export function themedHero(scheme: ColorScheme, id?: string | null) {
  if (isDefault(id)) return adminHero[scheme];
  const shades = hostelTheme(id);
  return scheme === "dark"
    ? { from: shades.dark.heroFrom, to: shades.dark.heroTo }
    : { from: shades.light.accent, to: shades.light.deep };
}

/** `roleAccent[key][scheme]`; the hostel's own portals (admin, resident, public) take the theme, and every one in a client's app. */
export function roleColor(key: RoleAccentKey, scheme: ColorScheme, id?: string | null) {
  if (isDefault(id) || !(CLIENT || key === "ADMIN" || key === "RESIDENT" || key === "PUBLIC")) return roleAccent[key][scheme];
  return hostelTheme(id)[scheme].accent;
}
