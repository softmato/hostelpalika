"use client";

import { BRAND_COLOR, hostelTheme, readableBrandColor } from "@hostel/shared/brand/themes";
import { formatHostelDate, formatHostelDateTime } from "@hostel/shared/calendar/bs";
import {
  DEFAULT_NATIVE_PRICE,
  hasNativePart,
  NATIVE_ADDRESS_NAMES,
  NATIVE_APP_PREFIX,
  NATIVE_CYCLE_NAMES,
  NATIVE_PART_NAMES,
  NATIVE_PARTS,
  NATIVE_PORTAL_NAME,
  NATIVE_PAY_DAYS,
  NATIVE_TEST_DAYS,
  type NativeAsked,
  type NativeFlow,
  nativeShortName,
  nativeCanGoLive,
  type NativeList,
  nativePackageLabel,
  nativePackageNames,
  nativePackagePrice,
  type NativePart,
  nativePartsOf,
  type NativePrice,
  type NativeState,
} from "@hostel/shared/plans/native-brand";
import { nativeGuide, type NativeTab } from "@hostel/shared/plans/native-guide";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { HowList, NativeGuideButton } from "@/app/_components/native-guide";
import { FinalLook, PictureField } from "@/app/_components/native-picture-field";
import { type Bill, NewsList, PaymentsPanel, rupees } from "@/app/_components/native-progress";
import { Phone } from "@/app/_components/native-screen";
import { CopyButton } from "@/app/_components/payment-method-ui";
import {
  DataTable,
  InitialsAvatar,
  PortalPageHeader,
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
import { browserApi } from "@/lib/browser-api";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";
import { Message } from "./core-portal-shared";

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

export type NativeBrand = Partial<NativeFlow> & {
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
  steps?: { done: boolean; hand: boolean; key: string }[];
  testers?: Tester[];
};

export type Tester = { email: string | null; id: string; name: string };

export const STATES: Record<NativeState, { label: string; tone: SoftTone }> = {
  ENDED: { label: "Ended", tone: "slate" },
  GRACE: { label: "Grace", tone: "amber" },
  LIVE: { label: "Live", tone: "green" },
  OFF: { label: "Off", tone: "rose" },
  PREVIEW: { label: "Preview", tone: "blue" },
  SETUP: { label: "Setting up", tone: "amber" },
};

const DOCUMENTS = "/api/v1/platform/subscriptions/documents";
const CYCLES = { monthly: "Monthly", halfYearly: "Half-yearly", annual: "Yearly" };
export const HOME = "/platform/native-branding";
const BUILD = `${HOME}/new`;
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
function RequestsPanel({ brands, onChanged, rows }: { brands: NativeBrand[]; onChanged: () => void; rows: NativeAsked[] }) {
  const list = useNativeList();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [accepting, setAccepting] = useState<NativeAsked | null>(null);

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
          const { address, appId, color, cycle, host, message: words, name, parts } = row.package;
          const price = nativePackagePrice(list, parts, address);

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
                  Setup {rupees(price.setup)}, then {rupees(price[cycle])} for {NATIVE_CYCLE_NAMES[cycle]}
                </p>
                <p className="mt-0.5 break-words text-muted-foreground">
                  {host ?? NATIVE_ADDRESS_NAMES[address]}
                  {appId ? `, ${NATIVE_APP_PREFIX}${appId}` : ""}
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
                  <>
                    <Button onClick={() => setAccepting(row)} size="sm">Accept</Button>
                    <Button asChild size="sm" variant="outline"><Link href={`${BUILD}?hostel=${row.hostel.id}`}>Change</Link></Button>
                  </>
                )}
                <Button disabled={busy === row.id} onClick={() => void close(row)} size="sm" variant="outline">Close</Button>
              </div>
            </li>
          );
        })}
      </ul>
      {accepting ? <AcceptDialog onClose={() => setAccepting(null)} request={accepting} /> : null}
    </Panel>
  );
}

/** One press starts a client: their package as they sent it, the first half billed, and a mail to the owner. */
function AcceptDialog({ onClose, request: { hostel, package: asked } }: { onClose: () => void; request: NativeAsked }) {
  const router = useRouter();
  const invalidate = useInvalidateResources();
  const { setup } = nativePackagePrice(useNativeList(), asked.parts, asked.address);
  const [slug, setSlug] = useState(asked.appId ?? nativeShortName(asked.name));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function accept(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await browserApi(platformEndpoints.nativeBrands, { body: JSON.stringify({ hostelId: hostel.id, parts: asked.parts, slug }), method: "POST" });
      invalidate(platformEndpoints.nativeBrands);
      router.push(`${HOME}/${hostel.id}`);
    } catch (error) {
      setMessage(problem(error, "Could not accept it."));
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={(open) => (open || busy ? undefined : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Accept {hostel.name}?</DialogTitle>
          <DialogDescription>
            {setup ? `The owner gets a mail to sign the agreement and pay ${rupees(Math.ceil(setup / 2))}, half of the setup. The work starts the day they pay.` : "The owner gets a mail to sign the agreement."}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => void accept(event)}>
          <Input
            hint={`${NATIVE_APP_PREFIX}${slug || "…"} is the app's ID on Google Play. It can never change.`}
            label="App ID"
            name="slug"
            onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 31))}
            value={slug}
          />
          <Message value={message} />
          <DialogFooter>
            <Button disabled={busy || slug.length < 3} type="submit">{busy ? "Accepting" : "Accept"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The package its owner sent, or we built for them, beside the steps: nothing chosen is out of sight. */
function AskedPanel({ request: { contact, package: { address, appId, cycle, host, message, name, parts }, sentAt } }: { request: NativeAsked }) {
  const facts: [string, ReactNode][] = [
    ["Name", name],
    ["Package", nativePackageNames(parts).join(", ")],
    ["Address", host ?? NATIVE_ADDRESS_NAMES[address]],
    ...(appId ? ([["App ID", `${NATIVE_APP_PREFIX}${appId}`]] as [string, ReactNode][]) : []),
    ["Pay for", NATIVE_CYCLE_NAMES[cycle]],
    ["Owner", contact.name],
    ["Phone", contact.phone ? <a className="underline-offset-2 hover:underline" href={`tel:${contact.phone}`}>{contact.phone}</a> : "—"],
    ["Date", formatHostelDate(sentAt)],
  ];

  return (
    <Panel title="What they want">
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
  const resource = usePortalResource<{ brands: NativeBrand[]; ours?: Release | null; requests?: NativeAsked[] }>(platformEndpoints.nativeBrands, {
    errorMessage: "Could not load Native Branding.",
  });
  const brands = resource.data?.brands ?? [];
  const requests = resource.data?.requests ?? [];
  const add = (
    <>
      <NativeGuideButton />
      <Button asChild size="sm">
        <Link href={BUILD}>
          <Plus className="size-4" />
          Add a hostel
        </Link>
      </Button>
    </>
  );

  return (
    <div className="mx-auto max-w-[1448px] space-y-4">
      <PortalPageHeader actions={add} title="Native Branding" />
      <Message value={resource.message} />
      {requests.length ? <RequestsPanel brands={brands} onChanged={() => void resource.refresh()} rows={requests} /> : null}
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
  // Before it is live there is no period to tell of: where its test stands instead.
  if (row.state === "SETUP" || row.state === "PREVIEW") {
    facts.splice(1, facts.length - 1, ["Setup paid", `${rupees(row.setupPaid ?? 0)} of ${rupees(row.setupFee ?? 0)}`]);
    if (row.state === "PREVIEW") facts.push(["Testing", row.approved ? "Approved" : row.problem ? "Stopped by a problem" : row.testOver ? "Over, waits for the rest" : `Until ${formatHostelDate(row.testEnds)}`]);
  } else if (row.payBy) facts.push(["First period, pay by", formatHostelDate(row.payBy)]);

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
          <div className="grid gap-4">
            {row.problem ? (
              <Panel action={<SoftBadge tone="rose">{formatHostelDate(row.problem.at)}</SoftBadge>} title="The owner found a problem">
                <p className="text-[13.5px] whitespace-pre-line">{row.problem.text}</p>
                <p className="mt-2 text-[13px] text-muted-foreground">Their days to test are stopped. Press Ready to test again when it is fixed.</p>
              </Panel>
            ) : null}
            <StepsPanel onChanged={changed} onOpen={setTab} row={row} />
          </div>
          <div className="grid gap-4">
            <UpdatesPanel onChanged={changed} row={row} />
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
            <TestersPanel endpoint={platformEndpoints.nativeBrand(row.hostel.id)} onChanged={changed} testers={row.testers} />
          </div>
        </TabsContent>
        <TabsContent className="max-w-3xl data-[state=inactive]:hidden" forceMount value="money">
          <div className="grid gap-4">
            <MoneyPanel key={JSON.stringify([row.price, row.parts])} onChanged={changed} row={row} />
            <PaymentsPanel bills={row.bills ?? []} documents={DOCUMENTS} payments={row.payments ?? []} />
          </div>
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
  const did = (key: string) => steps.some((step) => step.key === key && step.done);
  const paid = did("agreement") && did("setupRest");
  const ready = nativeCanGoLive(steps);

  function tick(key: string) {
    const checklist = steps.filter((step) => step.hand && step.done !== (step.key === key)).map((step) => step.key);
    void change("Saved.", at, "PATCH", { checklist });
    setChosen(undefined);
  }

  async function toTest() {
    const sure = await confirm({
      actionLabel: "Ready to test",
      description: `The owner gets a mail, and has ${NATIVE_TEST_DAYS} days to try it and approve it. Only testers see it.`,
      title: "Tell the owner it is ready?",
    });
    if (sure) await change("The owner was told.", `${at}/preview`, "POST", { on: true });
  }

  async function goLive() {
    const sure = await confirm({
      actionLabel: "Go live",
      description: paid ? `Everybody sees the new name from now on. The first period is billed today, and the owner has ${NATIVE_PAY_DAYS} days to pay.` : "No period is paid. One free month starts today, for everybody, without a setup fee or a signed agreement.",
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
          {row.state === "SETUP" || row.problem || row.testOver ? (
            <Button disabled={busy || !did("address")} onClick={() => void toTest()} size="sm">
              {row.state === "SETUP" ? "Ready to test" : "Ready to test again"}
            </Button>
          ) : null}
          {row.state === "PREVIEW" ? (
            <Button disabled={busy} onClick={() => void change("Hidden.", `${at}/preview`, "POST", { on: false })} size="sm" variant="outline">
              Hide from testers
            </Button>
          ) : null}
          <Button disabled={busy || !ready} onClick={() => void goLive()} size="sm" variant="outline">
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
    <Panel title="Package and prices">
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
      <Message value={message} />
      <div className="mt-4 flex flex-wrap gap-2">
        {row.price.setup > 0 ? (
          <Button disabled={busy} onClick={() => void change("Bill ready.", `${at}/bills`, "POST", { kind: "setup" })} size="sm" variant="outline">
            Bill setup
          </Button>
        ) : null}
        {(row.end ? (Object.keys(CYCLES) as (keyof typeof CYCLES)[]) : []).map((cycle) => (
          <Button disabled={busy} key={cycle} onClick={() => void change("Bill ready.", `${at}/bills`, "POST", { cycle, kind: "period" })} size="sm" variant="outline">
            Bill {CYCLES[cycle].toLowerCase()}
          </Button>
        ))}
      </div>
      {confirmDialog}
    </Panel>
  );
}

const COMMON_NEWS = ["Your address works.", "Your name, logo and colour are in.", "Your app is being built.", "Your app is with Google for review."];

/** How the work goes, to the owner: a mail, a notification, and the list in their portal. */
function UpdatesPanel({ onChanged, row }: { onChanged: (text: string) => void; row: NativeBrand }) {
  const { busy, change, message } = useChange(onChanged);
  const [text, setText] = useState("");
  const sent = row.updates ?? [];

  return (
    <Panel title="Send an update">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void change("Sent to the owner.", `${platformEndpoints.nativeBrand(row.hostel.id)}/updates`, "POST", { message: text.trim() }).then((done) => {
            if (done) setText("");
          });
        }}
      >
        <TextArea label="How the work goes" name="update" onChange={(event) => setText(event.target.value.slice(0, 1000))} value={text} />
        <div className="flex flex-wrap gap-1.5">
          {COMMON_NEWS.filter((news) => !sent.some((one) => one.text === news)).map((news) => (
            <button
              className="rounded-full border border-border px-3 py-1.5 text-[12.5px] transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              key={news}
              onClick={() => setText(news)}
              type="button"
            >
              {news}
            </button>
          ))}
        </div>
        <Message value={message} />
        <div>
          <Button disabled={busy || text.trim().length < 3} size="sm" type="submit" variant="outline">Send to the owner</Button>
        </div>
      </form>
      {sent.length ? <div className="mt-4 border-t border-border/60 pt-4"><NewsList news={sent} /></div> : null}
    </Panel>
  );
}

/** Who sees the brand before it is live. We add anybody; an owner adds the people of their hostel. */
export function TestersPanel({ children, endpoint, onChanged, testers }: { children?: ReactNode; endpoint: string; onChanged: (text: string) => void; testers?: Tester[] }) {
  const { busy, change, message } = useChange(onChanged);
  const [account, setAccount] = useState("");
  const at = `${endpoint}/testers`;

  return (
    <Panel title="Testers">
      {children}
      {testers?.length ? (
        <ul className="mb-3 divide-y divide-border/60 text-[13.5px]">
          {testers.map((tester) => (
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
        <TextArea label="Emails or phone numbers, one on each line" name="account" onChange={(event) => setAccount(event.target.value)} value={account} />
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
  // The one the owner asked for, until one is saved.
  const [host, setHost] = useState(row.host ?? row.request?.package.host ?? "");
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
    const body = { ...look, iconUrl: undefined, logoUrl: undefined };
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
          <PictureField label="Logo" live onPick={(logo) => set({ logoAssetId: logo?.id ?? null, logoUrl: logo?.url ?? null })} url={look.logoUrl} />
          <PictureField label="App icon" live onPick={(icon) => set({ iconAssetId: icon?.id ?? null, iconUrl: icon?.url ?? null })} url={look.iconUrl} />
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
          {owner ? <FinalLook /> : null}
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
