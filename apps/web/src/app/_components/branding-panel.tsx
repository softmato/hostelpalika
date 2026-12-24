"use client";

import Link from "next/link";
import { useLayoutEffect, useState, type FormEvent } from "react";

import { DEFAULT_HOSTEL_THEME, HOSTEL_THEMES, hostelShades, type HostelTheme, hostelTheme } from "@hostel/shared/brand/themes";

import { browserClientBrand } from "@/lib/client-brand";

import { Message } from "@/app/_components/portal-shared";
import { Input } from "@/app/_components/shared-ui";
import { useUploader } from "@/components/uploads";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";

const SETTINGS = "/api/v1/hostel-admin/branding";
/** The shell's own read: refreshed after a save so the header changes at once. */
export const SHOWN_BRANDING = "/api/v1/account/branding";

type Branding = { displayName: string; logoAssetId: string | null; logoUrl: string | null; theme: string };
type Settings = {
  /** What it costs a year on top of the hostel's own plan; null when it is not sold that way. */
  addonYearly?: number | null;
  branding: Branding;
  requiredPlan: string | null;
  unlocked: boolean;
};

/**
 * Settings → Branding: the hostel's own name and logo in place of the
 * platform's inside the portal, the app and resident emails. Receipts stay the platform's. Every plan sees it; without
 * the plan or the add-on that opens it the form is locked and points to billing. The theme
 * swaps the accent colour; the app icon and splash never change.
 */
export function BrandingPanel() {
  const settings = usePortalResource<Settings>(SETTINGS, { errorMessage: "Branding could not be loaded." });
  const shown = usePortalResource<unknown>(SHOWN_BRANDING);
  const logo = useUploader({ accessLevel: "PUBLIC", kind: "image", label: "Logo", optimizeImage: true });
  const [draft, setDraft] = useState<Branding | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const data = settings.data;
  if (!data) return <Message value={settings.message} />;

  const current = draft ?? data.branding;
  const locked = !data.unlocked;

  async function pickLogo(file: File | undefined) {
    const uploaded = file ? await logo.upload(file) : null;
    logo.clear();
    if (uploaded?.assetId) {
      setDraft({ ...current, logoAssetId: uploaded.assetId, logoUrl: uploaded.url ?? (file ? URL.createObjectURL(file) : current.logoUrl) });
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await browserApi(SETTINGS, {
        body: JSON.stringify({ displayName: current.displayName, logoAssetId: current.logoAssetId, theme: current.theme }),
        method: "PUT",
      });
      setDraft(null);
      settings.refresh();
      shown.refresh();
      setMessage("Branding saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Branding could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-4" onSubmit={save}>
      {locked ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 p-3">
          <p className="text-[13.5px]">
            {data.addonYearly
              ? `Add Inside Custom Branding to your plan for NPR ${data.addonYearly.toLocaleString("en-IN")} a year. It comes with ${data.requiredPlan ?? "a higher plan"}.`
              : `Inside Custom Branding comes with ${data.requiredPlan ?? "a higher plan"}.`}
          </p>
          <Link className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-[13px] font-semibold hover:bg-muted" href="/hostel-admin/billing">
            {data.addonYearly ? "Add" : "Upgrade"}
          </Link>
        </div>
      ) : null}
      <fieldset className="grid gap-4 disabled:opacity-60" disabled={locked || busy}>
        <Input
          hint="Shown at the top of the portal, the app and resident emails."
          label="Display name"
          name="displayName"
          onChange={(event) => setDraft({ ...current, displayName: event.target.value.slice(0, 40) })}
          value={current.displayName}
        />
        <div className="flex items-center gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40">
            {current.logoUrl ? <img alt="Logo" className="size-full object-contain" src={current.logoUrl} /> : null}
          </div>
          <label className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-[13px] font-semibold hover:bg-muted">
            {current.logoUrl ? "Change logo" : "Upload logo"}
            <input accept="image/*" className="sr-only" onChange={(event) => void pickLogo(event.target.files?.[0])} type="file" />
          </label>
          {current.logoUrl ? (
            <Button onClick={() => setDraft({ ...current, logoAssetId: null, logoUrl: null })} size="sm" type="button" variant="ghost">
              Remove
            </Button>
          ) : null}
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-[1fr_auto]">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-[13px] font-semibold">Theme</legend>
          <div className="grid grid-cols-2 gap-2">
            {HOSTEL_THEMES.map((theme) => (
              <label
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border p-2.5 text-[13px] font-medium has-[:checked]:border-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
                key={theme.id}
              >
                <input
                  checked={current.theme === theme.id}
                  className="sr-only"
                  name="theme"
                  onChange={() => setDraft({ ...current, theme: theme.id })}
                  type="radio"
                  value={theme.id}
                />
                <span
                  aria-hidden
                  className="size-6 shrink-0 rounded-full"
                  style={{ background: `linear-gradient(135deg, ${theme.light.accent} 50%, ${theme.dark.accent} 50%)` }}
                />
                <span className="min-w-0 truncate">{theme.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
          <ThemePreview logoUrl={current.logoUrl} name={current.displayName} theme={hostelTheme(current.theme)} />
        </div>
        <p className="sr-only">The theme changes the accent colour of the portal and the app. The app icon and the opening screen stay the same.</p>
        <div>
          <Button disabled={locked || busy || logo.isUploading} size="sm" type="submit">
            Save
          </Button>
        </div>
      </fieldset>
      <Message value={message} />
    </form>
  );
}

/** A mini phone Home in the chosen theme, so the owner sees the change before saving. Light scheme only. */
export function ThemePreview({ logoUrl, name, theme }: { logoUrl: string | null; name: string; theme: HostelTheme }) {
  const { accent, deep, soft } = theme.light;

  return (
    <div aria-hidden className="mx-auto w-[210px] overflow-hidden rounded-[26px] border-[5px] border-neutral-900 bg-[#f7f7f6] text-[#1c1917]">
      <div className="flex items-center gap-2 bg-white px-3 pb-2 pt-3">
        {logoUrl ? (
          <img alt="" className="size-5 rounded object-contain" src={logoUrl} />
        ) : (
          <span className="size-5 rounded-md" style={{ background: accent }} />
        )}
        <span className="min-w-0 flex-1 truncate text-[12px] font-extrabold">{name || "Your hostel"}</span>
        <span className="size-3 rounded-full border-2 border-neutral-400" />
      </div>
      <div className="rounded-b-[20px] px-3 pb-7 pt-3 text-white" style={{ background: `linear-gradient(180deg, ${accent}, ${deep})` }}>
        <p className="text-[9px] opacity-80">Collected this month</p>
        <p className="text-[18px] font-bold leading-tight">NPR 1,24,500</p>
      </div>
      <div className="mx-3 -mt-4 grid grid-cols-3 gap-1 rounded-xl border border-black/5 bg-white p-2">
        {["Rooms", "Bills", "Notices"].map((label) => (
          <div className="grid justify-items-center gap-1" key={label}>
            <span className="grid size-6 place-items-center rounded-lg" style={{ background: soft }}>
              <span className="size-2.5 rounded-full" style={{ background: accent }} />
            </span>
            <span className="text-[8px]">{label}</span>
          </div>
        ))}
      </div>
      <div className="p-3">
        <div className="rounded-lg py-1.5 text-center text-[10px] font-semibold text-white" style={{ background: accent }}>
          Collect rent
        </div>
      </div>
      <div className="flex justify-around border-t border-black/5 bg-white py-2.5">
        {[0, 1, 2, 3].map((tab) => (
          <span className="h-1.5 w-6 rounded-full" key={tab} style={{ background: tab === 0 ? accent : "#d6d3d1" }} />
        ))}
      </div>
    </div>
  );
}

/** Where the browser keeps the hostel theme; the boot script in `app/layout.tsx` paints it before first paint. */
export const HOSTEL_THEME_KEY = "hostel-theme";

function savedThemeId() {
  try {
    return (JSON.parse(localStorage.getItem(HOSTEL_THEME_KEY) ?? "null") as { id?: string } | null)?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Puts a hostel theme's shades on <html> as `--t-*`; globals.css hands them to
 * the brand tokens. `undefined` means the branding read is still in flight, so
 * the saved theme stands; a known id (null = the platform green) is saved for
 * the next load. Layout effect, so a change never paints a frame of green.
 */
export function useHostelTheme(id: string | null | undefined) {
  useLayoutEffect(() => {
    // A client's own address wears the client's colour on every page: the boot script painted it.
    if (browserClientBrand()) return;
    const theme = hostelTheme(id === undefined ? savedThemeId() : id);
    const shades = hostelShades(theme);
    const isDefault = theme.id === DEFAULT_HOSTEL_THEME;
    if (id !== undefined) {
      try {
        if (isDefault) localStorage.removeItem(HOSTEL_THEME_KEY);
        else localStorage.setItem(HOSTEL_THEME_KEY, JSON.stringify({ id: theme.id, vars: shades }));
      } catch {
        // Storage off (private mode): the theme still shows, a reload flashes green.
      }
    }
    const root = document.documentElement;
    const unpaint = () => {
      delete root.dataset.hostelTheme;
      for (const name of Object.keys(shades)) root.style.removeProperty(name);
    };
    if (isDefault) {
      unpaint();
      return;
    }
    for (const [name, value] of Object.entries(shades)) root.style.setProperty(name, value);
    root.dataset.hostelTheme = theme.id;

    return unpaint;
  }, [id]);
}
