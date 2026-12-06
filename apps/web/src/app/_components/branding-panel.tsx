"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Message } from "@/app/_components/portal-shared";
import { Input } from "@/app/_components/shared-ui";
import { useUploader } from "@/components/uploads";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";

const SETTINGS = "/api/v1/hostel-admin/branding";
/** The shell's own read: refreshed after a save so the header changes at once. */
export const SHOWN_BRANDING = "/api/v1/account/branding";

type Branding = { displayName: string; logoAssetId: string | null; logoUrl: string | null };
type Settings = { branding: Branding; requiredPlan: string | null; unlocked: boolean };

/**
 * Settings → Branding: the hostel's own name and logo in place of the
 * platform's inside the portal, the app and resident emails. Receipts stay the platform's. Every plan sees it; below
 * the plan that includes it the form is locked and points to billing. The app
 * icon, splash and colours never change.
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
        body: JSON.stringify({ displayName: current.displayName, logoAssetId: current.logoAssetId }),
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
          <p className="text-[13.5px]">Comes with {data.requiredPlan ?? "a higher plan"}.</p>
          <Link className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-[13px] font-semibold hover:bg-muted" href="/hostel-admin/billing">
            Upgrade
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
        <p className="sr-only">The app icon, the opening screen and the colours stay the same.</p>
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
