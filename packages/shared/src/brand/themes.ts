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

export type HostelTheme = (typeof HOSTEL_THEMES)[number];
export type HostelThemeId = HostelTheme["id"];

export const DEFAULT_HOSTEL_THEME: HostelThemeId = "palika";

export const HOSTEL_THEME_IDS = HOSTEL_THEMES.map((theme) => theme.id) as [HostelThemeId, ...HostelThemeId[]];

/** The theme for a stored id; anything unknown or missing is the platform's own. */
export function hostelTheme(id?: string | null): HostelTheme {
  return HOSTEL_THEMES.find((theme) => theme.id === id) ?? HOSTEL_THEMES[0];
}
