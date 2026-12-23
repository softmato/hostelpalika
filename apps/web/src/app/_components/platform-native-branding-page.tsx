"use client";

import { BRAND_COLOR, hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";
import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";
import type { NativeState } from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { ThemePreview } from "@/app/_components/branding-panel";
import { CopyButton } from "@/app/_components/payment-method-ui";
import {
  DataTable,
  InitialsAvatar,
  PortalPageHeader,
  SearchField,
  SoftBadge,
  type SoftTone,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
  Th,
} from "@/app/_components/portal-dashboard-ui";
import { EmptyState, Input, LoadingRows, Panel, TextArea } from "@/app/_components/shared-ui";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUploader } from "@/components/uploads";
import { browserApi } from "@/lib/browser-api";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { type Hostel, Message } from "./core-portal-shared";

/**
 * Native Branding (docs/NATIVE_BRANDING.md): the hostels that run under their own name,
 * address and app. Superadmin only, and served by Go only
 * (server/internal/modules/nativebranding).
 */
type Look = {
  color: string;
  logoAssetId: string | null;
  logoUrl: string | null;
  name: string;
  shortName: string;
  supportEmail: string;
  supportPhone: string;
};

type Mail = {
  domain: string;
  records: { name: string; ok: boolean; priority: number; type: string; value: string }[];
  status: "" | "ACTIVE" | "BROKEN" | "PENDING";
};

type NativeBrand = {
  brand: Look;
  createdAt: string;
  cycle: "annual" | "halfYearly" | "monthly" | null;
  end: string | null;
  endedAt: string | null;
  graceUntil: string | null;
  host: string | null;
  hostel: { id: string; name: string; slug: string };
  mail: Mail;
  /** Our manual switch; `offSince` is the day it is off for whatever reason. */
  offAt: string | null;
  offReason: string;
  offSince: string | null;
  price: { annual: number; halfYearly: number; monthly: number; setup: number };
  slug: string;
  start: string | null;
  state: NativeState;
};

const STATES: Record<NativeState, { label: string; tone: SoftTone }> = {
  ENDED: { label: "Ended", tone: "slate" },
  GRACE: { label: "Grace", tone: "amber" },
  LIVE: { label: "Live", tone: "green" },
  OFF: { label: "Off", tone: "rose" },
  PREVIEW: { label: "Preview", tone: "blue" },
  SETUP: { label: "Setting up", tone: "amber" },
};

const CYCLES = { annual: "Yearly", halfYearly: "Half-yearly", monthly: "Monthly" };
const HOME = "/platform/native-branding";
const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;
const problem = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

export function PlatformNativeBrandingPageContent() {
  const [adding, setAdding] = useState(false);
  const resource = usePortalResource<{ brands: NativeBrand[] }>(platformEndpoints.nativeBrands, {
    errorMessage: "Could not load Native Branding.",
  });
  const brands = resource.data?.brands ?? [];
  const add = (
    <Button onClick={() => setAdding(true)} size="sm">
      <Plus className="size-4" />
      Add a hostel
    </Button>
  );

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      <PortalPageHeader actions={add} title="Native Branding" />
      <Message value={resource.message} />
      <Panel>
        {resource.state === "loading" ? <LoadingRows /> : null}
        {resource.state === "error" ? <EmptyState label="Native Branding could not be loaded." /> : null}
        {resource.state === "ready" && brands.length === 0 ? <EmptyState action={add} label="No hostel has its own brand yet." /> : null}
        {brands.length > 0 ? (
          <DataTable className="min-w-[720px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>Hostel</Th>
                <Th>Address</Th>
                <Th>State</Th>
                <Th>Runs until</Th>
                <Th align="right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {brands.map((row) => (
                <TableRow key={row.slug}>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      {row.brand.logoUrl ? (
                        <img alt="" className="size-8 rounded-lg object-contain" src={row.brand.logoUrl} />
                      ) : (
                        <InitialsAvatar name={row.brand.name || row.hostel.name} size="sm" tone="team" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-semibold text-foreground">{row.hostel.name}</p>
                        <p className="truncate text-[12px] text-muted-foreground">{row.slug}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{row.host ?? "—"}</TableCell>
                  <TableCell>
                    <SoftBadge tone={STATES[row.state].tone}>{STATES[row.state].label}</SoftBadge>
                  </TableCell>
                  <TableCell>{formatHostelDate(row.end)}</TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button asChild size="sm" variant="outline">
                        <Link aria-label={`Open ${row.hostel.name}`} href={`${HOME}/${row.hostel.id}`}>
                          Open
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </DataTable>
        ) : null}
      </Panel>
      {adding ? <AddDialog onClose={() => setAdding(false)} taken={brands.map((row) => row.hostel.id)} /> : null}
    </div>
  );
}

/** Pick the hostel, then the short name its app and address files are kept under. */
function AddDialog({ onClose, taken }: { onClose: () => void; taken: string[] }) {
  const router = useRouter();
  const invalidate = useInvalidateResources();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [hostel, setHostel] = useState<Hostel | null>(null);
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const found = usePortalResource<{ hostels: Hostel[] }>(
    search ? platformEndpoints.hostelList({ page: 1, pageSize: 6, search }) : null,
    { errorMessage: "Could not search hostels.", keepPrevious: true },
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!hostel || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { brand } = await browserApi<{ brand: NativeBrand }>(platformEndpoints.nativeBrands, {
        body: JSON.stringify({ hostelId: hostel.id, slug }),
        method: "POST",
      });
      invalidate(platformEndpoints.nativeBrands);
      router.push(`${HOME}/${brand.hostel.id}`);
    } catch (error) {
      setMessage(problem(error, "Could not add this hostel."));
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={(open) => (open || busy ? undefined : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a hostel</DialogTitle>
          <DialogDescription className="sr-only">Starts Native Branding for one hostel and all its branches.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
          {hostel ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <p className="min-w-0 truncate text-[13.5px] font-semibold">{hostel.name}</p>
              <Button disabled={busy} onClick={() => setHostel(null)} size="sm" type="button" variant="ghost">
                Change
              </Button>
            </div>
          ) : (
            <div className="grid gap-2">
              <SearchField onChange={setQuery} placeholder="Search hostels..." value={query} />
              {(search ? (found.data?.hostels ?? []) : [])
                .filter((row) => !row.branchOf && !taken.includes(row.id))
                .map((row) => (
                  <button
                    className="rounded-lg border border-border px-3 py-2 text-left text-[13.5px] font-medium hover:bg-muted"
                    key={row.id}
                    onClick={() => {
                      setHostel(row);
                      setSlug((row.name.toLowerCase().match(/[a-z0-9]+/)?.[0] ?? "").slice(0, 31));
                    }}
                    type="button"
                  >
                    {row.name}
                    <span className="ml-2 text-[12px] font-normal text-muted-foreground">{row.location.area}</span>
                  </button>
                ))}
            </div>
          )}
          {hostel ? (
            <Input
              hint={`The app's id will be com.softmato.${slug || "…"}. It can never change.`}
              label="Short name"
              name="slug"
              onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 31))}
              value={slug}
            />
          ) : null}
          <Message value={message} />
          <DialogFooter>
            <Button disabled={!hostel || slug.length < 3 || busy} type="submit">
              Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PlatformNativeBrandPageContent({ hostelId }: { hostelId: string }) {
  const invalidate = useInvalidateResources();
  const resource = usePortalResource<{ brand: NativeBrand }>(platformEndpoints.nativeBrand(hostelId), {
    errorMessage: "Could not load this brand.",
  });
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const row = resource.data?.brand;

  function changed(text: string) {
    setMessage(text);
    resource.refresh();
    invalidate(platformEndpoints.nativeBrands);
  }

  async function flip(on: boolean, reason = "") {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(platformEndpoints.nativeBrandSwitch(hostelId), { body: JSON.stringify({ on, reason }), method: "POST" });
      setSwitching(false);
      changed(on ? "Switched on." : "Switched off.");
    } catch (error) {
      setMessage(problem(error, "Could not change the switch."));
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <PortalPageHeader
      actions={
        row ? (
          <Button disabled={busy} onClick={() => (row.offAt ? void flip(true) : setSwitching(true))} size="sm" variant="outline">
            {row.offAt ? "Switch on" : "Switch off"}
          </Button>
        ) : null
      }
      breadcrumb={[{ href: HOME, label: "Native Branding" }, row?.hostel.name ?? "Hostel"]}
      title={row?.hostel.name ?? "Native Branding"}
    />
  );

  if (!row) {
    return (
      <div className="mx-auto max-w-[1448px] space-y-4">
        {header}
        <Panel>{resource.state === "error" ? <EmptyState label={resource.message || "Could not load this brand."} /> : <LoadingRows />}</Panel>
      </div>
    );
  }

  const facts: Array<[string, string]> = [
    ["App id", `com.softmato.${row.slug}`],
    ["Paid", row.cycle ? CYCLES[row.cycle] : "—"],
    ["Started", formatHostelDate(row.start)],
    ["Runs until", formatHostelDate(row.end)],
    ["Grace until", formatHostelDate(row.graceUntil)],
    [row.state === "OFF" || row.state === "ENDED" ? "Off since" : "Turns off", formatHostelDate(row.offSince)],
    ["Setup price", rupees(row.price.setup)],
    ["Monthly", rupees(row.price.monthly)],
    ["Half-yearly", rupees(row.price.halfYearly)],
    ["Yearly", rupees(row.price.annual)],
  ];

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      {header}
      <Message value={message} />
      <div className="grid items-start gap-4 2xl:grid-cols-[1fr_1.4fr]">
        <div className="grid gap-4">
          <Panel action={<SoftBadge tone={STATES[row.state].tone}>{STATES[row.state].label}</SoftBadge>} title="Now">
            {row.offAt ? (
              <p className="mb-3 rounded-lg bg-muted/60 p-3 text-[13px]">
                Switched off {formatHostelDateTime(row.offAt)}: {row.offReason}
              </p>
            ) : null}
            <dl className="divide-y divide-border/60 text-[13.5px]">
              {facts.map(([label, value]) => (
                <div className="flex justify-between gap-4 py-2" key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 truncate text-right font-medium text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <AddressPanel onChanged={() => changed("")} row={row} />
          <MailPanel onChanged={() => changed("")} row={row} />
        </div>
        <LookPanel key={JSON.stringify(row.brand)} onSaved={() => changed("Brand saved.")} row={row} />
      </div>
      {switching ? <OffDialog busy={busy} name={row.hostel.name} onClose={() => setSwitching(false)} onOff={(reason) => void flip(false, reason)} /> : null}
    </div>
  );
}

type Address = {
  host: string;
  problem: string | null;
  ready: boolean;
  record: { name: string; type: string; value: string } | null;
  uploads: boolean;
};

/** One record for their people to add where their domain is managed. */
function DnsRecord({ record }: { record: { name: string; ok?: boolean; priority?: number; type: string; value: string } }) {
  const rows = [["Type", record.type], ["Name", record.name], ["Value", record.value], ...(record.priority ? [["Priority", String(record.priority)]] : [])];

  return (
    <dl className="divide-y divide-border/60 rounded-lg border border-border px-3 text-[13px]">
      {rows.map(([label, value]) => (
        <div className="flex items-center justify-between gap-3 py-2" key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="flex min-w-0 items-center gap-2 font-medium">
            <span className="truncate">{value}</span>
            <CopyButton label={label} value={value} />
          </dd>
        </div>
      ))}
      {record.ok === undefined ? null : (
        <div className="flex items-center justify-between gap-3 py-2">
          <dt className="text-muted-foreground">Status</dt>
          <dd><SoftBadge tone={record.ok ? "green" : "amber"}>{record.ok ? "Found" : "Not found yet"}</SoftBadge></dd>
        </div>
      )}
    </dl>
  );
}

/** Where their portal lives, and the one DNS record their people have to add for it. */
function AddressPanel({ onChanged, row }: { onChanged: () => void; row: NativeBrand }) {
  const { confirm, confirmDialog } = useConfirm();
  const [host, setHost] = useState(row.host ?? "");
  const [address, setAddress] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function ask(path: string, init: { body?: string; method: string }) {
    setBusy(true);
    setMessage("");
    try {
      const { address: now } = await browserApi<{ address: Address }>(`${platformEndpoints.nativeBrandAddress(row.hostel.id)}${path}`, init);
      setAddress(now.host ? now : null);
      setHost(now.host);
      if (now.host !== (row.host ?? "")) onChanged();
    } catch (error) {
      setMessage(problem(error, "Could not set the address."));
    } finally {
      setBusy(false);
    }
  }

  async function save(to: string | null) {
    const sure = !row.host || (await confirm({
      actionLabel: to ? "Change address" : "Remove address",
      description: `${row.host} stops opening for everyone at once.`,
      title: to ? "Change the address?" : "Remove the address?",
      tone: "destructive",
    }));
    if (sure) await ask("", { body: JSON.stringify({ host: to }), method: "PUT" });
  }
  const same = host.trim().toLowerCase() === (row.host ?? "");

  return (
    <Panel
      action={address ? <SoftBadge tone={address.ready ? "green" : "amber"}>{address.ready ? "Working" : "Not ready"}</SoftBadge> : null}
      title="Address"
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save(host.trim());
        }}
      >
        <Input label="Web address" name="host" onChange={(event) => setHost(event.target.value)} placeholder="portal.wowresidency.com" value={host} />
        {address?.record ? <DnsRecord record={address.record} /> : null}
        {address?.problem ? <p className="text-[13px] text-muted-foreground">{address.problem}</p> : null}
        {address && !address.uploads ? <p className="text-[13px] text-destructive">Photos cannot be uploaded from this address yet. Check again.</p> : null}
        <Message value={message} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || same || !host.trim()} size="sm" type="submit">
            Save
          </Button>
          {row.host ? (
            <>
              <Button disabled={busy || !same} onClick={() => void ask("/check", { method: "POST" })} size="sm" type="button" variant="outline">
                Check
              </Button>
              <Button disabled={busy} onClick={() => void save(null)} size="sm" type="button" variant="ghost">
                Remove
              </Button>
            </>
          ) : null}
        </div>
      </form>
      {confirmDialog}
    </Panel>
  );
}

const MAIL_STATUS = { ACTIVE: ["Working", "green"], BROKEN: ["Stopped working", "rose"], PENDING: ["Not ready", "amber"] } as const;

/** The domain their mail is sent from, and the DNS records it needs. */
function MailPanel({ onChanged, row }: { onChanged: () => void; row: NativeBrand }) {
  const { confirm, confirmDialog } = useConfirm();
  const { mail } = row;
  const [domain, setDomain] = useState(mail.domain);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function ask(path: string, init: { body?: string; method: string }) {
    setBusy(true);
    setMessage("");
    try {
      const { mail: now } = await browserApi<{ mail: Mail }>(`${platformEndpoints.nativeBrandMail(row.hostel.id)}${path}`, init);
      setDomain(now.domain);
      onChanged();
    } catch (error) {
      setMessage(problem(error, "Could not set the mail domain."));
    } finally {
      setBusy(false);
    }
  }

  async function save(to: string | null) {
    const sure = !mail.domain || (await confirm({
      actionLabel: to ? "Change domain" : "Remove domain",
      description: `Mail stops leaving from ${mail.domain} at once.`,
      title: to ? "Change the mail domain?" : "Remove the mail domain?",
      tone: "destructive",
    }));
    if (sure) await ask("", { body: JSON.stringify({ domain: to }), method: "PUT" });
  }
  const same = domain.trim().toLowerCase() === mail.domain;
  const [label, tone] = MAIL_STATUS[mail.status || "PENDING"];

  return (
    <Panel action={mail.domain ? <SoftBadge tone={tone}>{label}</SoftBadge> : null} title="Mail">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save(domain.trim());
        }}
      >
        <Input label="Mail domain" name="domain" onChange={(event) => setDomain(event.target.value)} placeholder="mail.wowresidency.com" value={domain} />
        {mail.records.map((record) => <DnsRecord key={`${record.type} ${record.name}`} record={record} />)}
        <Message value={message} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || same || !domain.trim()} size="sm" type="submit">
            Save
          </Button>
          {mail.domain ? (
            <>
              <Button disabled={busy || !same} onClick={() => void ask("/check", { method: "POST" })} size="sm" type="button" variant="outline">
                Check
              </Button>
              <Button disabled={busy} onClick={() => void save(null)} size="sm" type="button" variant="ghost">
                Remove
              </Button>
            </>
          ) : null}
        </div>
      </form>
      {confirmDialog}
    </Panel>
  );
}

/** What people see in place of HostelPalika: name, logo, colour, and who to call. */
function LookPanel({ onSaved, row }: { onSaved: () => void; row: NativeBrand }) {
  const [look, setLook] = useState(row.brand);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const logo = useUploader({ accessLevel: "PUBLIC", kind: "image", label: "Logo", optimizeImage: true });
  const set = (part: Partial<Look>) => setLook((now) => ({ ...now, ...part }));

  const valid = BRAND_COLOR.test(look.color);
  const nearest = valid ? readableBrandColor(look.color) : look.color;
  const colorWrong = look.color !== "" && (!valid || nearest !== look.color);

  async function pickLogo(file: File | undefined) {
    const uploaded = file ? await logo.upload(file) : null;
    logo.clear();
    if (uploaded?.assetId) set({ logoAssetId: uploaded.assetId, logoUrl: uploaded.url ?? (file ? URL.createObjectURL(file) : null) });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const { logoUrl: _shown, ...body } = look;
    try {
      await browserApi(platformEndpoints.nativeBrand(row.hostel.id), { body: JSON.stringify(body), method: "PATCH" });
      onSaved();
    } catch (error) {
      setMessage(problem(error, "Could not save the brand."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Brand">
      <form className="grid items-start gap-5 md:grid-cols-[1fr_auto]" onSubmit={(event) => void save(event)}>
        <fieldset className="grid min-w-0 gap-4" disabled={busy}>
          <Input label="Name" name="name" onChange={(event) => set({ name: event.target.value.slice(0, 40) })} value={look.name} />
          <Input
            hint="Under the app's icon. 12 letters at most."
            label="Short name"
            name="shortName"
            onChange={(event) => set({ shortName: event.target.value.slice(0, 12) })}
            value={look.shortName}
          />
          <div className="flex items-center gap-4">
            <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40">
              {look.logoUrl ? <img alt="Logo" className="size-full object-contain" src={look.logoUrl} /> : null}
            </div>
            <label className="cursor-pointer rounded-lg border border-border px-3 py-1.5 text-[13px] font-semibold hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
              {look.logoUrl ? "Change logo" : "Upload logo"}
              <input accept="image/*" className="sr-only" onChange={(event) => void pickLogo(event.target.files?.[0])} type="file" />
            </label>
            {look.logoUrl ? (
              <Button onClick={() => set({ logoAssetId: null, logoUrl: null })} size="sm" type="button" variant="ghost">
                Remove
              </Button>
            ) : null}
          </div>
          <div className="grid gap-2">
            <div className="flex items-end gap-3">
              <input
                aria-label="Pick the brand colour"
                className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-border bg-background p-1"
                onChange={(event) => set({ color: event.target.value.toLowerCase() })}
                type="color"
                value={valid ? look.color : "#0a8a4b"}
              />
              <div className="flex-1">
                <Input
                  label="Brand colour"
                  name="color"
                  onChange={(event) => set({ color: event.target.value.trim().toLowerCase().slice(0, 7) })}
                  placeholder="#7a1f2b"
                  value={look.color}
                />
              </div>
            </div>
            {colorWrong ? (
              <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-destructive" role="alert">
                {valid ? "White text cannot be read on this colour." : "Use a colour like #7a1f2b."}
                {valid ? (
                  <Button className="text-foreground" onClick={() => set({ color: nearest })} size="sm" type="button" variant="outline">
                    <span aria-hidden className="size-3.5 rounded-full" style={{ background: nearest }} />
                    Use {nearest}
                  </Button>
                ) : null}
              </p>
            ) : null}
          </div>
          <Input
            label="Support email"
            name="supportEmail"
            onChange={(event) => set({ supportEmail: event.target.value })}
            type="email"
            value={look.supportEmail}
          />
          <Input
            label="Support phone"
            name="supportPhone"
            onChange={(event) => set({ supportPhone: event.target.value.slice(0, 20) })}
            type="tel"
            value={look.supportPhone}
          />
          <Message value={message} />
          <div>
            <Button disabled={busy || colorWrong || logo.isUploading} size="sm" type="submit">
              Save
            </Button>
          </div>
        </fieldset>
        <ThemePreview logoUrl={look.logoUrl} name={look.name || row.hostel.name} theme={hostelTheme(valid ? nearest : null)} />
      </form>
    </Panel>
  );
}

function OffDialog({ busy, name, onClose, onOff }: { busy: boolean; name: string; onClose: () => void; onOff: (reason: string) => void }) {
  const [reason, setReason] = useState("");

  return (
    <Dialog onOpenChange={(open) => (open || busy ? undefined : onClose())} open>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Switch off {name}?</DialogTitle>
          <DialogDescription>HostelPalika&apos;s name and look come back everywhere within a minute. Nothing is lost.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onOff(reason.trim());
          }}
        >
          <TextArea label="Reason" name="reason" onChange={(event) => setReason(event.target.value.slice(0, 500))} value={reason} />
          <DialogFooter>
            <Button disabled={busy || reason.trim().length < 3} type="submit" variant="destructive">
              Switch off
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
