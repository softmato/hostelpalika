/**
 * Custom Branding themes (plans service `public-page-branding`, Max): the accent
 * a hostel's portal and app wear in place of the platform green. Palika Green is
 * the platform's own and the default. The id is stored on
 * `HostelSettings.branding.theme`; Go keeps the same ids in `hostels/branding.go`.
 *
 * Only the accent changes. Warning, destructive and success keep their colours
 * because they carry meaning, and receipts stay the platform's.
 *
 * `light.accent` carries white text (≥ 4.5:1); `dark.accent` carries `dark.on`.
 * No imports: Metro aliases this file into the app like `brand.ts`.
 *
 * Native Branding wears the client's own colour instead: a `#rrggbb` in place of an id, with
 * every other shade worked out from it. Go: `platform/nativebrand/color.go`; both pass
 * `testdata/vectors/brand-colors.json`.
 */
export const HOSTEL_THEMES = [
  {
    id: "palika",
    name: "Palika Green",
    light: { accent: "#0a8a4b", deep: "#046b48", soft: "#e7f4ec" },
    dark: { accent: "#12a95d", on: "#04140c", soft: "#10301f", heroFrom: "#0b3f2a", heroTo: "#06301f" },
  },
  {
    id: "himal",
    name: "Himal Blue",
    light: { accent: "#1d5fd6", deep: "#1748a8", soft: "#e8effc" },
    dark: { accent: "#4d8ef7", on: "#050f24", soft: "#13233f", heroFrom: "#12305f", heroTo: "#0b2149" },
  },
  {
    id: "phewa",
    name: "Phewa Teal",
    light: { accent: "#0b7a82", deep: "#075c62", soft: "#e3f3f4" },
    dark: { accent: "#1fb3bc", on: "#021416", soft: "#0b2e31", heroFrom: "#0b3c40", heroTo: "#072d30" },
  },
  {
    id: "rhodo",
    name: "Rhododendron",
    light: { accent: "#c0265a", deep: "#8f1a42", soft: "#fbe8ee" },
    dark: { accent: "#f0588a", on: "#22040f", soft: "#3a1220", heroFrom: "#4a1428", heroTo: "#360d1d" },
  },
  {
    id: "dusk",
    name: "Dusk Violet",
    light: { accent: "#6d3fd1", deep: "#5229a8", soft: "#f0ebfc" },
    dark: { accent: "#a07ef7", on: "#120726", soft: "#241a3f", heroFrom: "#2c1c57", heroTo: "#1f1340" },
  },
  {
    id: "midnight",
    name: "Midnight Slate",
    light: { accent: "#334155", deep: "#1e293b", soft: "#eef1f5" },
    dark: { accent: "#cbd5e1", on: "#0f172a", soft: "#1e2633", heroFrom: "#1e293b", heroTo: "#111827" },
  },
] as const;

export type HostelThemeId = (typeof HOSTEL_THEMES)[number]["id"];
export type HostelTheme = {
  dark: { accent: string; heroFrom: string; heroTo: string; on: string; soft: string };
  /** One of {@link HOSTEL_THEMES}, or the client's own `#rrggbb`. */
  id: string;
  light: { accent: string; deep: string; soft: string };
  name: string;
};

export const DEFAULT_HOSTEL_THEME: HostelThemeId = "palika";

export const HOSTEL_THEME_IDS = HOSTEL_THEMES.map((theme) => theme.id) as [HostelThemeId, ...HostelThemeId[]];

/** The theme for a stored id or a client's own colour; anything else is the platform's own. */
export function hostelTheme(id?: string | null): HostelTheme {
  if (id && BRAND_COLOR.test(id)) return colorTheme(id);

  return HOSTEL_THEMES.find((theme) => theme.id === id) ?? HOSTEL_THEMES[0];
}

/** A theme as the variables `globals.css` reads on <html data-hostel-theme>. */
export function hostelShades(theme: HostelTheme) {
  return {
    "--t": theme.light.accent,
    "--t-bright": theme.dark.accent,
    "--t-deep": theme.light.deep,
    "--t-on": theme.dark.on,
    "--t-soft": theme.light.soft,
    "--t-soft-dark": theme.dark.soft,
  };
}

export const BRAND_COLOR = /^#[0-9a-f]{6}$/;

/** WCAG AA for normal text. */
const MIN_CONTRAST = 4.5;
const BLACK = "#000000";
const WHITE = "#ffffff";

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** Moves a colour towards another by `share`, 0 to 1. */
export function mix(from: string, to: string, share: number) {
  const target = channels(to);

  return `#${channels(from)
    .map((value, at) => Math.round(value + (target[at]! - value) * share).toString(16).padStart(2, "0"))
    .join("")}`;
}

function luminance(hex: string) {
  const [red, green, blue] = channels(hex).map((value) => {
    const part = value / 255;

    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });

  return red! * 0.2126 + green! * 0.7152 + blue! * 0.0722;
}

function contrast(one: string, two: string) {
  const [dark, light] = [luminance(one), luminance(two)].sort((a, b) => a - b);

  return (light! + 0.05) / (dark! + 0.05);
}

/** The same colour, made just dark enough for white words to be read on it; itself when it already is. */
export function readableBrandColor(hex: string) {
  let nearest = hex;
  for (let step = 1; contrast(nearest, WHITE) < MIN_CONTRAST; step += 1) nearest = mix(hex, BLACK, step / 50);

  return nearest;
}

/** Every shade from one colour, in the proportions of the six themes above. */
function colorTheme(color: string): HostelTheme {
  const on = mix(color, BLACK, 0.88);
  let accent = mix(color, WHITE, 0.2);
  // On a dark screen the accent is lighter, until its own dark words can be read on it.
  for (let step = 5; contrast(accent, on) < 5.5 && step <= 20; step += 1) accent = mix(color, WHITE, step / 20);

  return {
    dark: { accent, heroFrom: mix(color, BLACK, 0.5), heroTo: mix(color, BLACK, 0.64), on, soft: mix(color, "#101418", 0.78) },
    id: color,
    light: { accent: color, deep: mix(color, BLACK, 0.23), soft: mix(color, WHITE, 0.9) },
    name: "Brand colour",
  };
}
