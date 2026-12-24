"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Message } from "@/app/_components/portal-shared";
import { Input } from "@/app/_components/shared-ui";
import { Glyph, type GlyphName } from "@/components/glyph";
import { useClientBrand } from "@/components/site-config-provider";
import { Button } from "@/components/ui/button";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { backlinkBadgeHtml, type BadgeTheme } from "@hostel/shared/brand/backlink-badge";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

type Status = "NOT_FOUND" | "SELF_REPORTED" | "UNREACHABLE" | "VERIFIED";
type Backlink = { backlink: { checkedAt: string | null; status: Status | null; url: string }; notLive: string | null; pageUrl: string };

const STATUS: Record<Status, { done: boolean; text: string }> = {
  NOT_FOUND: { done: false, text: `Page opened, but no link to ${PLATFORM_NAME} yet.` },
  SELF_REPORTED: { done: true, text: "Saved. Social pages can't be checked, so we take your word." },
  UNREACHABLE: { done: false, text: "We couldn't open that page." },
  VERIFIED: { done: true, text: "Link found." },
};

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="grid gap-2">
      <span className="text-sm font-semibold text-foreground">{label}</span>
      <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 py-1.5 pl-3 pr-1.5">
        <code className="min-w-0 flex-1 truncate text-[12.5px]">{value}</code>
        <Button
          onClick={async () => {
            await navigator.clipboard.writeText(value).catch(() => null);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Glyph className="size-3.5" name={copied ? "checkmark" : "copy"} />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

function Node({ glyph, highlight, title }: { glyph: GlyphName; highlight?: boolean; title: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center gap-2 rounded-lg border border-border bg-card px-2 py-3 text-center">
      <span
        className={`flex size-10 items-center justify-center rounded-full ${highlight ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"}`}
      >
        <Glyph className="size-5" name={glyph} />
      </span>
      <span className="w-full truncate text-[12.5px] font-semibold">{title}</span>
    </div>
  );
}

/** Your page → your HostelPalika page → Google: why the link helps, drawn rather than told. */
function Diagram({ pageUrl }: { pageUrl: string }) {
  const arrow = <Glyph className="size-4 self-center text-primary" name="arrow-forward" />;

  return (
    <figure className="grid grid-cols-[1fr_auto_1fr_auto_1fr] gap-2 rounded-xl border border-border bg-muted/40 p-3">
      <Node glyph="globe" title="Your website or Facebook" />
      {arrow}
      <Node glyph="link" highlight title={pageUrl.replace(/^https?:\/\//, "")} />
      {arrow}
      <Node glyph="trending-up" title="Higher on Google" />
      <figcaption className="sr-only">
        A link from your own site to your {PLATFORM_NAME} page tells search engines both pages are real, so your
        page shows up higher for people searching for hostels near you.
      </figcaption>
    </figure>
  );
}

/** The badge exactly as it will look on their site: the same HTML they copy, on a footer-like ground. */
function BadgePreview({ html, theme }: { html: string; theme: BadgeTheme }) {
  return (
    <div
      className={`flex items-center justify-center rounded-xl border border-border px-4 py-6 ${theme === "dark" ? "bg-neutral-900" : "bg-muted/40"}`}
      // Our own string (`backlinkBadgeHtml`) around the API's page URL, nothing user-typed.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Profile → Link to us: the page to link to, ready to paste, and a check that the link is there. Optional. */
export function BacklinkPanel() {
  const resource = usePortalResource<Backlink>(hostelAdminEndpoints.backlink, { errorMessage: "Could not load." });
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [theme, setTheme] = useState<BadgeTheme>("light");

  const data = resource.data;
  if (!data) return <Message value={resource.message} />;

  const value = url ?? data.backlink.url;
  const status = data.backlink.status ? STATUS[data.backlink.status] : null;

  async function save(next: string, event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await browserApi(hostelAdminEndpoints.backlink, { body: JSON.stringify({ url: next }), method: "PUT" });
      setUrl(null);
      resource.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not check the link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5">
      {data.notLive ? (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[13px]">
          <Glyph className="mt-0.5 size-4 shrink-0 text-warning" name="alert-circle" />
          <span>
            <span className="block font-semibold">Your hostel is not published yet</span>
            <span className="block text-muted-foreground">
              {data.notLive} Until it is, this link opens a &ldquo;not found&rdquo; page.
            </span>
          </span>
        </div>
      ) : null}
      <Diagram pageUrl={data.pageUrl} />
      <div className="grid gap-3">
        <CopyRow label="Your page" value={data.pageUrl} />
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">Badge for your website footer</span>
            <div className="flex rounded-lg border border-border p-0.5 text-[12px]">
              {(["light", "dark"] as const).map((option) => (
                <button
                  aria-pressed={theme === option}
                  className={`rounded-md px-2.5 py-1 capitalize ${theme === option ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
                  key={option}
                  onClick={() => setTheme(option)}
                  type="button"
                >
                  {option}
                </button>
              ))}
            </div>
          </div>
          <BadgePreview html={backlinkBadgeHtml(data.pageUrl, theme)} theme={theme} />
        </div>
        <CopyRow label="Badge code (HTML)" value={backlinkBadgeHtml(data.pageUrl, theme)} />
      </div>
      <form className="flex items-end gap-2" onSubmit={(event) => void save(value.trim(), event)}>
        <div className="min-w-0 flex-1">
          <Input
            label="Where did you add it?"
            name="backlinkUrl"
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://yourhostel.com"
            type="url"
            value={value}
          />
        </div>
        <Button className="h-11 px-5" disabled={busy || !value.trim()} loading={busy} type="submit">
          Check
        </Button>
        {data.backlink.url ? (
          <Button className="h-11" disabled={busy} onClick={() => void save("")} type="button" variant="ghost">
            Remove
          </Button>
        ) : null}
      </form>
      {status ? (
        <p className={`flex items-center gap-2 text-[13px] ${status.done ? "text-success" : "text-warning"}`}>
          <Glyph className="size-4" name={status.done ? "checkmark-circle" : "alert-circle"} />
          <span>
            {status.text}
            {data.backlink.checkedAt ? (
              <span className="text-muted-foreground"> · {formatHostelDate(data.backlink.checkedAt)}</span>
            ) : null}
          </span>
        </p>
      ) : null}
      <Message value={message} />
    </div>
  );
}

/** Dashboard nudge until a link is saved. Gone once it is. */
export function BacklinkCard() {
  const workspaceHref = useWorkspaceHref();
  // A link to HostelPalika's site: nothing to ask on a client's own address.
  const client = useClientBrand();
  const resource = usePortalResource<Backlink>(client ? null : hostelAdminEndpoints.backlink);
  const status = resource.data?.backlink.status;
  if (!resource.data || (status && STATUS[status].done)) return null;

  return (
    <Link
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 hover:bg-muted/40"
      href={workspaceHref("/hostel-admin/profile?section=link")}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Glyph className="size-[18px]" name="link" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold">Link your website to your {PLATFORM_NAME} page</span>
        <span className="block text-[12px] text-muted-foreground">Helps both rank on Google.</span>
      </span>
      <Glyph className="size-4 text-muted-foreground" name="chevron-forward" />
    </Link>
  );
}
