"use client";

import { BRAND_COLOR, hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";
import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";
import {
  DEFAULT_NATIVE_PRICE,
  hasNativePart,
  NATIVE_ADDRESS_NAMES,
  NATIVE_CYCLE_NAMES,
  NATIVE_PART_NAMES,
  NATIVE_PARTS,
  NATIVE_PORTAL_NAME,
  type NativeAsked,
  nativeCanGoLive,
  type NativeList,
  nativePackageLabel,
  nativePackageNames,
  nativePackagePrice,
  type NativePart,
  nativePartsOf,
  type NativePrice,
  nativeShortName,
  type NativeState,
} from "@hostel/shared/plans/native-brand";
import { nativeGuide, type NativeTab } from "@hostel/shared/plans/native-guide";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { HowList, NativeGuideButton } from "@/app/_components/native-guide";
import { Phone } from "@/app/_components/native-screen";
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
import { CheckCircle2, ChevronDown, Circle, Plus } from "@/components/icons";
import { useSiteConfig } from "@/components/site-config-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
export type Look = {
  color: string;
  iconAssetId: string | null;
  iconUrl: string | null;
  logoAssetId: string | null;
  logoUrl: string | null;
  name: string;
  shortName: string;
  supportEmail: string;
  supportPhone: string;
};

export type Mail = {
  domain: string;
  records: { name: string; ok: boolean; priority: number; type: string; value: string }[];
  status: "" | "ACTIVE" | "BROKEN" | "PENDING";
};

/** What the Release button last did for an app (`.github/workflows/release-app.yml`). */
type Release = {
  at: string | null;
  behind: number;
  failed: boolean;
  needsBuild: boolean;
  note: string;
  number: number | null;
  url: string;
};

export type Bill = {
  amountDue: number;
  /** Empty on a setup bill. */
  cycle: string;
  dueAt: string | null;
  inReview: boolean;
  invoiceNumber: string;
  kind: "NATIVE" | "NATIVE_SETUP";
};

type NativeBrand = {
  agreement: { refCode: string; signedAt: string; signerName: string } | null;
  /** The copy signed before a price changed. */
  oldCopy: string | null;
  android: { certificates: string[]; package: string | null; storeUrl: string | null };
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
  /** Of its package, beside the web portal. */
  parts: NativePart[];
  price: NativePrice;
  release: Release | null;
  slug: string;
  start: string | null;
  state: NativeState;
  /** Only on one brand's own page. */
  bills?: Bill[];
  /** What its owner sent us last. */
  request?: NativeAsked;
  /** `more`: the first period was paid, and costs this much more now. */
  steps?: { done: boolean; hand: boolean; key: string; more?: number }[];
  testers?: { email: string | null; id: string; name: string }[];
};

export const STATES: Record<NativeState, { label: string; tone: SoftTone }> = {
  ENDED: { label: "Ended", tone: "slate" },
  GRACE: { label: "Grace", tone: "amber" },
  LIVE: { label: "Live", tone: "green" },
  OFF: { label: "Off", tone: "rose" },
  PREVIEW: { label: "Preview", tone: "blue" },
  SETUP: { label: "Setting up", tone: "amber" },
};

const CYCLES = { monthly: "Monthly", halfYearly: "Half-yearly", annual: "Yearly" };
const HOME = "/platform/native-branding";
export const rupees = (amount: number) => `NPR ${amount.toLocaleString("en-IN")}`;
export const problem = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** Beside ours at a glance: whose app did not get the last release. */
function AppRelease({ release }: { release: Release | null | undefined }) {
  if (!release) return <>—</>;
  const [label, tone]: [string, SoftTone] = release.needsBuild
    ? ["Needs a new build", "rose"]
    : release.behind
      ? [`${release.behind} behind`, release.failed ? "rose" : "amber"]
      : release.failed
        ? ["Last one failed", "rose"]
        : ["Up to date", "green"];

  return (
    <a className="inline-flex items-center gap-2 hover:underline" href={release.url || undefined} rel="noreferrer" target="_blank" title={release.note || undefined}>
      {release.number ? `Release ${release.number}` : "Never"}
      <SoftBadge tone={tone}>{label}</SoftBadge>
    </a>
  );
}

/** The packages owners built and sent from their portal, with who to call. Each waits until we set it up or close it. The same rows are in Feedback, as Sales. */
function RequestsPanel({ brands, onChanged, onSetUp, rows }: { brands: NativeBrand[]; onChanged: () => void; onSetUp: (row: NativeAsked) => void; rows: NativeAsked[] }) {
  const list = useNativeList();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  async function close(row: NativeAsked) {
    setBusy(row.id);
    setMessage("");
    try {
      await browserApi(`/api/v1/platform/feedback/${row.id}`, { body: JSON.stringify({ status: "DONE" }), method: "PATCH" });
      onChanged();
    } catch (error) {
      setMessage(problem(error, "Could not close this request."));
    } finally {
      setBusy("");
    }
  }

  return (
    <Panel title="Requests">
      <Message value={message} />
      <ul className="divide-y divide-border/60">
        {rows.map((row) => {
          const { address, color, cycle, message: words, name, parts } = row.package;
          const price = nativePackagePrice(list, parts);

          return (
            <li className="flex flex-wrap items-start justify-between gap-4 py-4 first:pt-0 last:pb-0" key={row.id}>
              <div className="min-w-0 flex-1 basis-72 text-[13.5px]">
                <p className="flex items-center gap-2 font-semibold">
                  <span aria-hidden className="size-3.5 shrink-0 rounded-full border border-border" style={{ background: color }} />
                  {row.hostel.name}
                  {name === row.hostel.name ? null : <span className="font-normal text-muted-foreground">as {name}</span>}
                </p>
                <p className="mt-1">{nativePackageNames(parts).join(", ")}</p>
                <p className="mt-0.5 text-muted-foreground tabular-nums">
                  Setup {rupees(price.setup)}, then {rupees(price[cycle])} for {NATIVE_CYCLE_NAMES[cycle]}. Address: {NATIVE_ADDRESS_NAMES[address]}.
                </p>
                {words ? <p className="mt-2 whitespace-pre-line">{words}</p> : null}
                <p className="mt-2 text-[12.5px] text-muted-foreground">
                  {row.contact.name}
                  {row.contact.phone ? <> · <a className="font-medium text-foreground underline-offset-2 hover:underline" href={`tel:${row.contact.phone}`}>{row.contact.phone}</a></> : null} · {formatHostelDate(row.sentAt)}
                </p>
              </div>
              <div className="flex gap-2">
                {brands.some((brand) => brand.hostel.id === row.hostel.id) ? (
                  <Button asChild size="sm"><Link href={`${HOME}/${row.hostel.id}`}>Open</Link></Button>
                ) : (
                  <Button onClick={() => onSetUp(row)} size="sm">Set up</Button>
                )}
                <Button disabled={busy === row.id} onClick={() => void close(row)} size="sm" variant="outline">Close</Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** What the owner sent, beside the steps: Set up takes their request off the list, not out of sight. */
function AskedPanel({ request: { contact, package: { address, cycle, message, name, parts }, sentAt } }: { request: NativeAsked }) {
  const facts: [string, ReactNode][] = [
    ["Name", name],
    ["Package", nativePackageNames(parts).join(", ")],
    ["Address", NATIVE_ADDRESS_NAMES[address]],
    ["Pay for", NATIVE_CYCLE_NAMES[cycle]],
    ["Sent by", contact.name],
    ["Phone", contact.phone ? <a className="underline-offset-2 hover:underline" href={`tel:${contact.phone}`}>{contact.phone}</a> : "—"],
    ["Sent on", formatHostelDate(sentAt)],
  ];

  return (
    <Panel title="The owner asked for">
      <dl className="divide-y divide-border/60 text-[13.5px]">
        {facts.map(([label, value]) => (
          <div className="flex justify-between gap-4 py-2" key={label}>
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-medium text-foreground first-letter:uppercase">{value}</dd>
          </div>
        ))}
      </dl>
      {message ? <p className="mt-3 whitespace-pre-line rounded-lg bg-muted/60 p-3 text-[13px]">{message}</p> : null}
    </Panel>
  );
}

export function PlatformNativeBrandingPageContent() {
  const [adding, setAdding] = useState<NativeAsked | boolean>(false);
  const resource = usePortalResource<{ brands: NativeBrand[]; ours?: Release | null; requests?: NativeAsked[] }>(platformEndpoints.nativeBrands, {
    errorMessage: "Could not load Native Branding.",
  });
  const brands = resource.data?.brands ?? [];
  const requests = resource.data?.requests ?? [];
  const add = (
    <>
      <NativeGuideButton />
      <Button onClick={() => setAdding(true)} size="sm">
        <Plus className="size-4" />
        Add a hostel
      </Button>
    </>
  );

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      <PortalPageHeader actions={add} title="Native Branding" />
      <Message value={resource.message} />
      {requests.length ? <RequestsPanel brands={brands} onChanged={() => void resource.refresh()} onSetUp={setAdding} rows={requests} /> : null}
      <Panel>
        {resource.state === "loading" ? <LoadingRows /> : null}
        {resource.state === "error" ? <EmptyState label="Native Branding could not be loaded." /> : null}
        {resource.state === "ready" && brands.length === 0 ? <EmptyState action={add} label="No hostel has its own brand yet." /> : null}
        {brands.length > 0 ? (
          <DataTable className="min-w-[1000px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>Hostel</Th>
                <Th>Package</Th>
                <Th>Address</Th>
                <Th>State</Th>
                <Th>Runs until</Th>
                <Th>App</Th>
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
                  <TableCell>{nativePackageLabel(row.parts)}</TableCell>
                  <TableCell>{row.host ?? "—"}</TableCell>
                  <TableCell>
                    <SoftBadge tone={STATES[row.state].tone}>{STATES[row.state].label}</SoftBadge>
                  </TableCell>
                  <TableCell>{formatHostelDate(row.end)}</TableCell>
                  <TableCell>{hasNativePart(row.parts, "android") ? <AppRelease release={row.release} /> : "—"}</TableCell>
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
        {resource.data?.ours ? (
          <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-muted-foreground">
            HostelPalika&apos;s own app: <AppRelease release={resource.data.ours} />
          </p>
        ) : null}
      </Panel>
      {adding ? <AddDialog asked={adding === true ? undefined : adding} onClose={() => setAdding(false)} taken={brands.map((row) => row.hostel.id)} /> : null}
    </div>
  );
}

/** The list price of today; an API from before packages sends no parts. */
const useNativeList = (): NativeList => ({ ...DEFAULT_NATIVE_PRICE, ...useSiteConfig().plans.native });

/** What a client takes beside its web portal, which every package has. */
function PartsField({ onChange, parts }: { onChange: (parts: NativePart[]) => void; parts: NativePart[] }) {
  return (
    <fieldset className="grid gap-2.5 text-[13.5px]">
      <legend className="mb-2 font-medium">Package</legend>
      <label className="flex items-center gap-2.5 text-muted-foreground">
        <input checked className="size-4 accent-primary" disabled readOnly type="checkbox" />
        {NATIVE_PORTAL_NAME}
      </label>
      {NATIVE_PARTS.map((part) => (
        <label className="flex cursor-pointer items-center gap-2.5" key={part}>
          <input
            checked={parts.includes(part)}
            className="size-4 accent-primary"
            onChange={(event) => onChange(NATIVE_PARTS.filter((other) => (other === part ? event.target.checked : parts.includes(other))))}
            type="checkbox"
          />
          {NATIVE_PART_NAMES[part]}
        </label>
      ))}
    </fieldset>
  );
}

/** Any hostel: pick it, the package it agreed, then the short name its app and address files are kept under. `asked` fills in what its owner sent. */
function AddDialog({ asked, onClose, taken }: { asked?: NativeAsked; onClose: () => void; taken: string[] }) {
  const router = useRouter();
  const invalidate = useInvalidateResources();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [hostel, setHostel] = useState<Pick<Hostel, "id" | "name"> | null>(asked?.hostel ?? null);
  const [slug, setSlug] = useState(asked ? nativeShortName(asked.hostel.name) : "");
  const [parts, setParts] = useState<NativePart[]>(asked?.package.parts ?? [...NATIVE_PARTS]);
  const price = nativePackagePrice(useNativeList(), parts);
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
        body: JSON.stringify({ hostelId: hostel.id, parts, slug }),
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
                      setSlug(nativeShortName(row.name));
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
          {hostel ? (
            <>
              <PartsField onChange={setParts} parts={parts} />
              <p className="text-[13.5px] text-muted-foreground">
                Setup {rupees(price.setup)}, then {rupees(price.monthly)} a month. You can change the price after this.
              </p>
            </>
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
  const [tab, setTab] = useState<NativeTab>("steps");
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
          <>
            <NativeGuideButton parts={row.parts} slug={row.slug} />
            <Button disabled={busy} onClick={() => (row.offAt ? void flip(true) : setSwitching(true))} size="sm" variant="outline">
              {row.offAt ? "Switch on" : "Switch off"}
            </Button>
          </>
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
    ["Package", nativePackageLabel(row.parts)],
    ["Paid", row.cycle ? CYCLES[row.cycle] : "—"],
    ["Started", formatHostelDate(row.start)],
    ["Runs until", formatHostelDate(row.end)],
    ["Grace until", formatHostelDate(row.graceUntil)],
    [row.state === "OFF" || row.state === "ENDED" ? "Off since" : "Turns off", formatHostelDate(row.offSince)],
  ];

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      {header}
      <Message value={message} />
      {/* Every tab stays mounted, so nothing typed is lost by looking at another one. */}
      <Tabs className="gap-4" onValueChange={(value) => setTab(value as NativeTab)} value={tab}>
        <div className="overflow-x-auto pb-1.5">
          <TabsList variant="line">
            <TabsTrigger value="steps">Steps</TabsTrigger>
            <TabsTrigger value="money">Package and bills</TabsTrigger>
            <TabsTrigger value="brand">Brand</TabsTrigger>
            <TabsTrigger value="address">{hasNativePart(row.parts, "mail") ? "Address and mail" : "Address"}</TabsTrigger>
            {hasNativePart(row.parts, "android") ? <TabsTrigger value="app">App</TabsTrigger> : null}
          </TabsList>
        </div>
        <TabsContent className="grid items-start gap-4 data-[state=inactive]:hidden xl:grid-cols-[1.6fr_1fr]" forceMount value="steps">
          <StepsPanel onChanged={changed} onOpen={setTab} row={row} />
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
            {row.request ? <AskedPanel request={row.request} /> : null}
            <TestersPanel onChanged={changed} row={row} />
          </div>
        </TabsContent>
        <TabsContent className="max-w-3xl data-[state=inactive]:hidden" forceMount value="money">
          <MoneyPanel key={JSON.stringify([row.price, row.parts])} onChanged={changed} row={row} />
        </TabsContent>
        <TabsContent className="data-[state=inactive]:hidden" forceMount value="brand">
          <LookPanel
            endpoint={platformEndpoints.nativeBrand(hostelId)}
            hostel={row.hostel.name}
            key={JSON.stringify(row.brand)}
            now={row.brand}
            onSaved={() => changed("Brand saved.")}
          />
        </TabsContent>
        <TabsContent className="grid items-start gap-4 data-[state=inactive]:hidden xl:grid-cols-2" forceMount value="address">
          <AddressPanel onChanged={() => changed("")} row={row} />
          {hasNativePart(row.parts, "mail") ? <MailPanel onChanged={() => changed("")} row={row} /> : null}
        </TabsContent>
        {hasNativePart(row.parts, "android") ? (
          <TabsContent className="max-w-3xl data-[state=inactive]:hidden" forceMount value="app">
            <AppPanel key={JSON.stringify(row.android)} onSaved={() => changed("App saved.")} row={row} />
          </TabsContent>
        ) : null}
      </Tabs>
      {switching ? <OffDialog busy={busy} name={row.hostel.name} onClose={() => setSwitching(false)} onOff={(reason) => void flip(false, reason)} /> : null}
    </div>
  );
}

/** Runs one change on this brand and says how it went. */
function useChange(onChanged: (text: string) => void) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function change(done: string, path: string, method: string, body?: unknown) {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(path, { body: body === undefined ? undefined : JSON.stringify(body), method });
      onChanged(done);
      return true;
    } catch (error) {
      setMessage(problem(error, "Could not save."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, change, message };
}

const TAB_NAMES: Record<NativeTab, string> = { address: "Address", app: "App", brand: "Brand", money: "Package and bills", steps: "Steps" };

/**
 * From request to live, one step open at a time: what to do, and the page to do it on. The
 * server ticks what it can see; the rest is ticked by hand.
 */
function StepsPanel({ onChanged, onOpen, row }: { onChanged: (text: string) => void; onOpen: (tab: NativeTab) => void; row: NativeBrand }) {
  const { busy, change, message } = useChange(onChanged);
  const { confirm, confirmDialog } = useConfirm();
  const steps = row.steps ?? [];
  const guide = nativeGuide(row.slug);
  const next = steps.find((step) => !step.done)?.key;
  // Undefined: nobody chose yet, so the next step is the open one, and moves on when it is done.
  const [chosen, setChosen] = useState<string | null>();
  const open = chosen === undefined ? next : chosen;
  const at = platformEndpoints.nativeBrand(row.hostel.id);
  // Paid at an older price still: going live then says what is missing, and offers no free month.
  const paid = steps.some((step) => step.key === "period" && (step.done || step.more));
  const ready = nativeCanGoLive(steps);

  function tick(key: string) {
    const checklist = steps.filter((step) => step.hand && step.done !== (step.key === key)).map((step) => step.key);
    void change("Saved.", at, "PATCH", { checklist });
    setChosen(undefined);
  }

  async function goLive() {
    const sure = await confirm({
      actionLabel: "Go live",
      description: paid ? "The paid period starts today, for everybody." : "No period is paid. One free month starts today, for everybody, without a setup fee or a signed agreement.",
      title: `Put ${row.brand.name || row.hostel.name} live?`,
    });
    if (sure) await change("Live.", `${at}/go-live`, "POST", paid ? {} : { free: "monthly" });
  }

  return (
    <Panel
      action={
        <span className="text-[13px] text-muted-foreground">
          {steps.filter((step) => step.done).length} of {steps.length}
        </span>
      }
      title="Steps"
    >
      <ul className="divide-y divide-border/60">
        {steps.map((step) => {
          const help = guide.find((one) => one.key === step.key);
          const isOpen = open === step.key;

          return (
            <li key={step.key}>
              <button
                aria-expanded={isOpen}
                className="flex min-h-12 w-full items-center gap-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setChosen(isOpen ? null : step.key)}
                type="button"
              >
                {step.done ? <CheckCircle2 className="size-5 shrink-0 text-brand-teal" /> : <Circle className="size-5 shrink-0 text-muted-foreground" />}
                <span className={`min-w-0 flex-1 text-[14px] ${step.done && !isOpen ? "text-muted-foreground" : "font-medium"}`}>
                  {help?.title ?? step.key}
                  <span className="sr-only">{step.done ? ", done" : ", not done"}</span>
                </span>
                {step.key === next ? <SoftBadge tone="amber">Next</SoftBadge> : null}
                {step.more ? <span className="text-[13px] font-medium tabular-nums">{rupees(step.more)} more to pay</span> : null}
                <span className="hidden text-[12.5px] text-muted-foreground sm:block">{help?.who}</span>
                <ChevronDown aria-hidden className={`size-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen && help ? (
                <div className="space-y-4 pb-5 pl-8">
                  <p className="text-[12.5px] text-muted-foreground">{help.when}</p>
                  <HowList how={help.how} />
                  <div className="flex flex-wrap items-center gap-2 empty:hidden">
                    {help.tab ? (
                      <Button onClick={() => onOpen(help.tab!)} size="sm" variant={step.done ? "outline" : "default"}>
                        Open {TAB_NAMES[help.tab]}
                      </Button>
                    ) : null}
                    {step.hand ? (
                      <Button disabled={busy} onClick={() => tick(step.key)} size="sm" variant={step.done ? "outline" : "default"}>
                        {step.done ? "Undo" : "Mark done"}
                      </Button>
                    ) : null}
                    {step.key === "agreement" && (row.agreement?.refCode ?? row.oldCopy) ? (
                      <a className="text-[13px] font-medium text-brand-teal hover:underline" href={`${at}/agreement?format=pdf`} rel="noreferrer" target="_blank">
                        {row.agreement?.refCode ?? `Signed at the old prices: ${row.oldCopy}`}
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <Message value={message} />
      {row.state === "SETUP" || row.state === "PREVIEW" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void change("Saved.", `${at}/preview`, "POST", { on: row.state === "SETUP" })} size="sm" variant="outline">
            {row.state === "SETUP" ? "Show to testers" : "Hide from testers"}
          </Button>
          <Button disabled={busy || !ready} onClick={() => void goLive()} size="sm" variant={paid ? "default" : "outline"}>
            {paid ? "Go live" : "Go live, one month free"}
          </Button>
          {ready ? null : <p className="w-full text-[13px] text-muted-foreground">{steps.some((step) => step.key === "mail") ? "The address and the mail must work first." : "The address must work first."}</p>}
        </div>
      ) : null}
      {confirmDialog}
    </Panel>
  );
}

const PRICES = { setup: "Setup, once", ...CYCLES } as const;

/** The package and price this client agreed, and the bills that wait. */
function MoneyPanel({ onChanged, row }: { onChanged: (text: string) => void; row: NativeBrand }) {
  const { busy, change, message } = useChange(onChanged);
  const { confirm, confirmDialog } = useConfirm();
  const list = useNativeList();
  const [price, setPrice] = useState(row.price);
  const [parts, setParts] = useState(() => nativePartsOf(row.parts));
  const at = platformEndpoints.nativeBrand(row.hostel.id);
  const samePackage = parts.join() === nativePartsOf(row.parts).join();
  const same = samePackage && (Object.keys(PRICES) as (keyof typeof PRICES)[]).every((key) => price[key] === row.price[key]);

  /**
   * A part put in or taken out moves the price they agreed by what the part costs today, so a
   * discount stays. Counted from the saved package each time: undoing a click gives it back.
   */
  function changeParts(next: NativePart[]) {
    const cost = (of: NativePart[], key: keyof NativePrice) => of.reduce((sum, part) => sum + list.parts[part][key], 0);
    const by = (key: keyof NativePrice, least: number) => Math.max(least, row.price[key] + cost(next, key) - cost(nativePartsOf(row.parts), key));
    setParts(next);
    setPrice({ annual: by("annual", 1), halfYearly: by("halfYearly", 1), monthly: by("monthly", 1), setup: by("setup", 0) });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const adds = row.end && parts.some((part) => !hasNativePart(row.parts, part));
    const sure =
      !row.agreement ||
      (await confirm({
        actionLabel: "Change it",
        description: `The signed agreement names the old package and prices, so the owner has to sign again.${adds ? " A new part works at once and is charged from the next period." : ""}`,
        title: samePackage ? "Change the prices?" : "Change the package?",
        tone: "destructive",
      }));
    if (sure) await change("Saved.", at, "PATCH", samePackage ? { price } : { parts, price });
  }

  return (
    <Panel title="Package, prices and bills">
      <form className="grid gap-4" onSubmit={(event) => void save(event)}>
        <PartsField onChange={changeParts} parts={parts} />
        <div className="grid grid-cols-2 gap-3">
          {(Object.keys(PRICES) as (keyof typeof PRICES)[]).map((key) => (
            <Input
              key={key}
              label={`${PRICES[key]}, NPR`}
              min={key === "setup" ? "0" : "1"}
              name={key}
              onChange={(event) => setPrice((now) => ({ ...now, [key]: Math.trunc(Number(event.target.value)) || 0 }))}
              type="number"
              value={String(price[key])}
            />
          ))}
        </div>
        {same ? null : (
          <div>
            <Button disabled={busy} size="sm" type="submit">
              Save
            </Button>
          </div>
        )}
      </form>
      {row.bills?.map((bill) => (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-[13.5px]" key={bill.invoiceNumber}>
          <span>
            <span className="block font-medium">
              {bill.kind === "NATIVE_SETUP" ? "Setup" : CYCLES[bill.cycle as keyof typeof CYCLES]}: {rupees(bill.amountDue)}
            </span>
            <span className="text-muted-foreground">{bill.invoiceNumber}</span>
          </span>
          <SoftBadge tone={bill.inReview ? "blue" : "amber"}>{bill.inReview ? "Being checked" : "Not paid"}</SoftBadge>
        </div>
      ))}
      <Message value={message} />
      <div className="mt-4 flex flex-wrap gap-2">
        {row.price.setup > 0 ? (
          <Button disabled={busy} onClick={() => void change("Bill ready.", `${at}/bills`, "POST", { kind: "setup" })} size="sm" variant="outline">
            Bill setup
          </Button>
        ) : null}
        {(Object.keys(CYCLES) as (keyof typeof CYCLES)[]).map((cycle) => (
          <Button disabled={busy} key={cycle} onClick={() => void change("Bill ready.", `${at}/bills`, "POST", { cycle, kind: "period" })} size="sm" variant="outline">
            Bill {CYCLES[cycle].toLowerCase()}
          </Button>
        ))}
      </div>
      {confirmDialog}
    </Panel>
  );
}

/** Who sees the brand before it is live. */
function TestersPanel({ onChanged, row }: { onChanged: (text: string) => void; row: NativeBrand }) {
  const { busy, change, message } = useChange(onChanged);
  const [account, setAccount] = useState("");
  const at = `${platformEndpoints.nativeBrand(row.hostel.id)}/testers`;

  return (
    <Panel title="Testers">
      {row.testers?.length ? (
        <ul className="mb-3 divide-y divide-border/60 text-[13.5px]">
          {row.testers.map((tester) => (
            <li className="flex items-center justify-between gap-3 py-2" key={tester.id}>
              <span className="min-w-0">
                <span className="block truncate font-medium">{tester.name}</span>
                {tester.email ? <span className="block truncate text-muted-foreground">{tester.email}</span> : null}
              </span>
              <Button disabled={busy} onClick={() => void change("Removed.", `${at}/${tester.id}`, "DELETE")} size="sm" variant="ghost">
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void change("Added.", at, "POST", { account: account.trim() }).then((added) => {
            if (added) setAccount("");
          });
        }}
      >
        <Input label="Email or phone" name="account" onChange={(event) => setAccount(event.target.value)} value={account} />
        <Message value={message} />
        <div>
          <Button disabled={busy || account.trim().length < 3} size="sm" type="submit" variant="outline">
            Add
          </Button>
        </div>
      </form>
    </Panel>
  );
}

export type Address = {
  host: string;
  problem: string | null;
  ready: boolean;
  record: { name: string; type: string; value: string } | null;
  uploads: boolean;
};

/** One record for their people to add where their domain is managed. */
export function DnsRecord({ record }: { record: { name: string; ok?: boolean; priority?: number; type: string; value: string } }) {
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
      description: to
        ? `${row.host} stops opening for everyone at once. Their installed app moves over when the new address works; then send out a new build.`
        : `${row.host} stops opening for everyone at once, and their installed app stops working.`,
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

export const MAIL_STATUS = { ACTIVE: ["Working", "green"], BROKEN: ["Stopped working", "rose"], PENDING: ["Not ready", "amber"] } as const;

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
        <Input label="Mail domain" name="domain" onChange={(event) => setDomain(event.target.value)} placeholder="wowresidency.com or mail.wowresidency.com" value={domain} />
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

/** Their Android app: the keys it is signed with, so it may open their links, and its page in the store. */
function AppPanel({ onSaved, row }: { onSaved: () => void; row: NativeBrand }) {
  const [certificates, setCertificates] = useState(row.android.certificates.join("\n"));
  const [storeUrl, setStoreUrl] = useState(row.android.storeUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const android = { certificates: certificates.split(/[\s,]+/).filter(Boolean), storeUrl: storeUrl.trim() };
    try {
      await browserApi(platformEndpoints.nativeBrand(row.hostel.id), { body: JSON.stringify({ android }), method: "PATCH" });
      onSaved();
    } catch (error) {
      setMessage(problem(error, "Could not save the app."));
      setBusy(false);
    }
  }

  return (
    <Panel action={<AppRelease release={row.release} />} title="App">
      <form className="grid gap-4" onSubmit={(event) => void save(event)}>
        <div className="flex items-center justify-between gap-3 text-[13.5px]">
          <span className="text-muted-foreground">App id</span>
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <span className="truncate">{row.android.package ?? `com.softmato.${row.slug}`}</span>
            <CopyButton label="App id" value={row.android.package ?? `com.softmato.${row.slug}`} />
          </span>
        </div>
        <TextArea
          label="SHA-256 fingerprints"
          name="certificates"
          onChange={(event) => setCertificates(event.target.value)}
          placeholder="One a line: the upload key's, then Google Play's from App signing"
          value={certificates}
        />
        <Input label="Google Play link" name="storeUrl" onChange={(event) => setStoreUrl(event.target.value)} value={storeUrl} />
        <Message value={message} />
        <div>
          <Button disabled={busy} size="sm" type="submit">
            Save
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** A square picture with its own upload: the logo, or the app's icon. */
function Picture({ label, onPick, url }: { label: string; onPick: (assetId: string | null, url: string | null) => void; url: string | null }) {
  const uploader = useUploader({ accessLevel: "PUBLIC", kind: "image", label, optimizeImage: true });

  async function pick(file: File | undefined) {
    const uploaded = file ? await uploader.upload(file) : null;
    uploader.clear();
    if (uploaded?.assetId) onPick(uploaded.assetId, uploaded.url ?? (file ? URL.createObjectURL(file) : null));
  }

  return (
    <div className="flex items-center gap-4">
      <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40">
        {url ? <img alt={label} className="size-full object-contain" src={url} /> : null}
      </div>
      <label className="cursor-pointer whitespace-nowrap rounded-lg border border-border px-3 py-1.5 text-[13px] font-semibold hover:bg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        {uploader.isUploading ? "Uploading…" : `${url ? "Change" : "Upload"} ${label.toLowerCase()}`}
        <input accept="image/*" className="sr-only" disabled={uploader.isUploading} onChange={(event) => void pick(event.target.files?.[0])} type="file" />
      </label>
      {url ? (
        <Button onClick={() => onPick(null, null)} size="sm" type="button" variant="ghost">
          Remove
        </Button>
      ) : null}
    </div>
  );
}

/** What people see in place of HostelPalika: name, logo, colour, and who to call. `owner`: the name is ours to change. */
export function LookPanel({ endpoint, hostel, now, onSaved, owner = false }: { endpoint: string; hostel: string; now: Look; onSaved: () => void; owner?: boolean }) {
  const [look, setLook] = useState(now);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const set = (part: Partial<Look>) => setLook((now) => ({ ...now, ...part }));

  const valid = BRAND_COLOR.test(look.color);
  const nearest = valid ? readableBrandColor(look.color) : look.color;
  const colorWrong = look.color !== "" && (!valid || nearest !== look.color);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const { iconUrl: _icon, logoUrl: _logo, ...body } = look;
    try {
      await browserApi(endpoint, { body: JSON.stringify(body), method: "PATCH" });
      onSaved();
    } catch (error) {
      setMessage(problem(error, "Could not save the brand."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Brand">
      <form className="grid items-start gap-5 md:grid-cols-[1fr_13rem]" onSubmit={(event) => void save(event)}>
        <fieldset className="grid min-w-0 gap-4" disabled={busy}>
          <Input label="Name" name="name" onChange={(event) => set({ name: event.target.value.slice(0, 40) })} readOnly={owner} value={look.name} />
          <Input
            hint={owner ? "Ask us to change a name." : "Under the app's icon. 12 letters at most."}
            label="Short name"
            name="shortName"
            onChange={(event) => set({ shortName: event.target.value.slice(0, 12) })}
            readOnly={owner}
            value={look.shortName}
          />
          <Picture label="Logo" onPick={(logoAssetId, logoUrl) => set({ logoAssetId, logoUrl })} url={look.logoUrl} />
          <Picture label="App icon" onPick={(iconAssetId, iconUrl) => set({ iconAssetId, iconUrl })} url={look.iconUrl} />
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
            <Button disabled={busy || colorWrong} size="sm" type="submit">
              Save
            </Button>
          </div>
        </fieldset>
        <Phone
          alt="The owner's Home in this name, logo and colour"
          className="mx-auto w-full max-w-[13rem] self-start"
          id="admin-phone"
          look={{ color: hostelTheme(valid ? nearest : null).light.accent, logo: look.logoUrl, name: look.name || hostel }}
          sizes="208px"
        />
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
