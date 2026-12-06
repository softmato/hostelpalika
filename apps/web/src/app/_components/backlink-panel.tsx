"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Message } from "@/app/_components/portal-shared";
import { Input } from "@/app/_components/shared-ui";
import { Glyph } from "@/components/glyph";
import { Button } from "@/components/ui/button";
import { useWorkspaceHref } from "@/hooks/use-workspace-href";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

type Status = "NOT_FOUND" | "SELF_REPORTED" | "UNREACHABLE" | "VERIFIED";
type Backlink = { backlink: { checkedAt: string | null; status: Status | null; url: string }; pageUrl: string };

const STATUS: Record<Status, { done: boolean; text: string }> = {
  NOT_FOUND: { done: false, text: `Page opened, but no link to ${PLATFORM_NAME} yet.` },
  SELF_REPORTED: { done: true, text: "Saved. Social pages can't be checked, so we take your word." },
  UNREACHABLE: { done: false, text: "We couldn't open that page." },
  VERIFIED: { done: true, text: "Link found." },
};

function snippet(pageUrl: string) {
  return `<a href="${pageUrl}">See us on ${PLATFORM_NAME}</a>`;
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="grid gap-1">
      <span className="text-[12px] font-semibold text-muted-foreground">{label}</span>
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

/** Your page → your HostelPalika page → Google: why the link helps, drawn rather than told. */
function Diagram({ pageUrl }: { pageUrl: string }) {
  const node = "flex flex-col items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-3 text-center";
  const arrow = <span aria-hidden className="h-px flex-1 min-w-4 bg-brand/50 after:float-right after:-mt-[3px] after:size-[7px] after:rotate-45 after:border-r after:border-t after:border-brand/70" />;

  return (
    <figure className="grid gap-2">
      <div className="flex items-center gap-2">
        <div className={node}>
          <Glyph className="size-5 text-foreground" name="globe" />
          <span className="text-[12px] font-semibold">Your website or Facebook</span>
        </div>
        {arrow}
        <div className={`${node} border-brand/40 bg-brand/5`}>
          <Glyph className="size-5 text-brand" name="link" />
          <span className="max-w-40 truncate text-[12px] font-semibold">{pageUrl.replace(/^https?:\/\//, "")}</span>
        </div>
        {arrow}
        <div className={node}>
          <Glyph className="size-5 text-foreground" name="trending-up" />
          <span className="text-[12px] font-semibold">Higher on Google</span>
        </div>
      </div>
      <figcaption className="sr-only">
        A link from your own site to your {PLATFORM_NAME} page tells search engines both pages are real, so your
        page shows up higher for people searching for hostels near you.
      </figcaption>
    </figure>
  );
}

/** Profile → Link to us: the page to link to, ready to paste, and a check that the link is there. Optional. */
export function BacklinkPanel() {
  const resource = usePortalResource<Backlink>(hostelAdminEndpoints.backlink, { errorMessage: "Could not load." });
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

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
      <Diagram pageUrl={data.pageUrl} />
      <div className="grid gap-3">
        <CopyRow label="Your page" value={data.pageUrl} />
        <CopyRow label="For a website (HTML)" value={snippet(data.pageUrl)} />
      </div>
      <form className="grid gap-2" onSubmit={(event) => void save(value.trim(), event)}>
        <Input
          label="Where did you add it?"
          name="backlinkUrl"
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://yourhostel.com"
          type="url"
          value={value}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy || !value.trim()} loading={busy} size="sm" type="submit">
            Check
          </Button>
          {data.backlink.url ? (
            <Button disabled={busy} onClick={() => void save("")} size="sm" type="button" variant="ghost">
              Remove
            </Button>
          ) : null}
        </div>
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
  const resource = usePortalResource<Backlink>(hostelAdminEndpoints.backlink);
  const status = resource.data?.backlink.status;
  if (!resource.data || (status && STATUS[status].done)) return null;

  return (
    <Link
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 hover:bg-muted/40"
      href={workspaceHref("/hostel-admin/profile?section=link")}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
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
