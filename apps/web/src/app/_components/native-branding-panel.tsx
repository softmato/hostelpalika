"use client";

import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { NATIVE_AGREEMENT_INTRO_NE, nativeAgreementInNepali } from "@hostel/shared/constants/native-agreement-ne";
import { DEFAULT_NATIVE_PRICE, hasNativePart, isOurNativeAddress, NATIVE_INCLUDED_NAMES, nativePackageNames, nativePackagePrice, NATIVE_APP_PREFIX, NATIVE_CYCLE_NAMES, type NativeFlow, type NativePart, type NativePrice, nativeProgress, type NativeRequest, type NativeState } from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { GuideLangSwitch, useGuideLang } from "@/app/_components/guide/guide-lang";
import { AgreementText, SignAgreement } from "@/app/_components/kyc-steps";
import { carryPackage, UploadPackage } from "@/app/_components/native-package-file";
import { Laptop, type NativeLook, Phone, SAMPLE_LOOK } from "@/app/_components/native-screen";
import {
  type Address,
  DnsRecord,
  type Look,
  LookPanel,
  type Mail,
  MAIL_STATUS,
  problem,
  STATES,
  type Tester,
  TestersPanel,
} from "@/app/_components/platform-native-branding-page";
import { type Bill, billName, NewsList, PaymentsPanel, ProgressList, rupees } from "@/app/_components/native-progress";
import { SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { CheckoutHandoffButton, useCheckoutHandoff } from "@/app/_components/checkout-handoff";
import { Panel, TextArea } from "@/app/_components/shared-ui";
import { useSiteConfig } from "@/components/site-config-provider";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { downloadFile } from "@/lib/downloads/downloader";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { Message } from "./core-portal-shared";

/**
 * Settings → Native Branding: the owner's side of docs/NATIVE_BRANDING.md. Where it stands,
 * what is to pay, and the parts of the setup that are theirs. Go: `nativebranding/owner.go`.
 */
const OWNER_NATIVE = platformEndpoints.ownerNativeBranding;

type Brand = NativeFlow & {
  agreement: { refCode: string; signedAt: string; signerName: string } | null;
  app: { storeUrl: string | null; updatedAt: string | null; version: number | null };
  bills: Bill[];
  cycle: keyof typeof CYCLES | null;
  daysLeft: number | null;
  end: string | null;
  graceUntil: string | null;
  host: string | null;
  look: Look;
  mail: Mail;
  offSince: string | null;
  /** Of its package, beside the web portal. */
  parts: NativePart[];
  paused: boolean;
  /** Of the setup fee, the next part to pay, while it has no bill yet. */
  setupDue?: number;
  start: string | null;
  state: NativeState;
  testers?: Tester[];
};

/** `request`: the package they sent us, while it waits. */
export type OwnerNative = { brand: Brand | null; hostelName: string; price: NativePrice; request?: NativeRequest };

const CYCLES = NATIVE_CYCLE_NAMES;
const DOCUMENTS = "/api/v1/hostel-admin/billing/documents";

export default function NativeBrandingPanel({ adminBase }: { adminBase: string }) {
  const resource = usePortalResource<OwnerNative>(OWNER_NATIVE);
  const data = resource.data;

  if (!data) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  const builder = `${adminBase}/native-branding`;

  return (
    <div className="grid gap-4">
      {data.request ? <Sent builder={builder} request={data.request} /> : null}
      {data.brand ? (
        <Rented brand={data.brand} builder={builder} hostel={data.hostelName} onChanged={() => void resource.refresh()} price={data.price} />
      ) : data.request ? null : (
        <Offer builder={builder} hostel={data.hostelName} />
      )}
    </div>
  );
}

/** A package file picked here opens the builder, filled in from it. */
function UploadHere({ builder }: { builder: string }) {
  const router = useRouter();

  return (
    <UploadPackage
      onRead={(pkg) => {
        carryPackage(pkg);
        router.push(builder);
      }}
      size="sm"
    />
  );
}

function Facts({ of }: { of: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-border/60 text-[13.5px]">
      {of.map(([label, value]) => (
        <div className="flex justify-between gap-4 py-2" key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right font-medium break-words whitespace-pre-line">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Sent({ builder, request }: { builder: string; request: NativeRequest }) {
  return (
    <Panel action={<SoftBadge tone="amber">We are looking at it</SoftBadge>} title={`Sent on ${formatHostelDate(request.sentAt)}`}>
      <p className="mb-3 text-[13.5px] text-muted-foreground">You get a mail when we accept it. Then you sign here, and pay half of the setup.</p>
      <Facts
        of={[
          ["Name", request.name],
          ["Colour", <span className="flex items-center gap-2" key="colour"><span className="size-4 rounded-full ring-1 ring-border" style={{ background: request.color }} />{request.color}</span>],
          ["Package", nativePackageNames(request.parts).join(", ")],
          ["Address", request.host ?? (request.address === "ours" ? `A name under ${new URL(PLATFORM_SITE_URL).host}` : "Your own domain")],
          ...(request.appId ? ([["App ID", `${NATIVE_APP_PREFIX}${request.appId}`]] as [string, string][]) : []),
          ["Pay for", CYCLES[request.cycle]],
          ...(request.message ? ([["You wrote", request.message]] as [string, string][]) : []),
        ]}
      />
      <div className="mt-3 flex flex-wrap items-start gap-2">
        <Button asChild size="sm" variant="outline">
          <Link href={builder}>Change it</Link>
        </Button>
        <UploadHere builder={builder} />
      </div>
    </Panel>
  );
}

function Offer({ builder, hostel }: { builder: string; hostel: string }) {
  const list = { ...DEFAULT_NATIVE_PRICE, ...useSiteConfig().plans.native };
  // Their logo from Custom Branding, when they have one.
  const logo = usePortalResource<{ branding: { logoUrl: string | null } }>("/api/v1/hostel-admin/branding").data?.branding.logoUrl ?? null;
  const look: NativeLook = { color: SAMPLE_LOOK.color, logo, name: hostel };

  return (
    <Panel title={`${PLATFORM_NAME} under your own name`}>
      <div className="grid items-center gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="relative px-[3%] pb-[9%]">
          <Laptop alt="Your portal on a laptop" id="admin-laptop" look={look} sizes="(min-width: 1024px) 480px, 84vw" />
          <Phone alt="Your app on a phone" className="absolute right-0 bottom-0 w-[24%]" id="resident-phone" look={look} sizes="130px" />
        </div>
        <div>
          <p className="text-[14px] leading-6 text-muted-foreground">Your own web address. Add your own app and mail if you need them.</p>
          <p className="mt-3 text-[15px] font-semibold tabular-nums">From {rupees(nativePackagePrice(list, []).monthly)} a month</p>
          <div className="mt-4 flex flex-wrap items-start gap-2">
            <Button asChild size="sm">
              <Link href={builder}>Build your package</Link>
            </Button>
            <UploadHere builder={builder} />
          </div>
        </div>
      </div>
    </Panel>
  );
}

function Rented({ brand, builder, hostel, onChanged, price }: { brand: Brand; builder: string; hostel: string; onChanged: () => void; price: NativePrice }) {
  const settingUp = brand.state === "SETUP" || brand.state === "PREVIEW";
  const facts: [string, string][] = [
    ["Package", nativePackageNames(brand.parts).join(", ")],
    ["Included", NATIVE_INCLUDED_NAMES],
    ["Address", brand.host ?? "Not set yet"],
    ...(hasNativePart(brand.parts, "android") ? ([["App", brand.app.version ? `Release ${brand.app.version}, ${formatHostelDate(brand.app.updatedAt)}` : "Not out yet"]] as [string, string][]) : []),
    ...(brand.end ? ([["Runs until", `${formatHostelDate(brand.end)}${brand.daysLeft ? ` (${brand.daysLeft} ${brand.daysLeft === 1 ? "day" : "days"} left)` : ""}`]] as [string, string][]) : []),
    ...(brand.state === "GRACE" ? ([["Turns off after", formatHostelDate(brand.graceUntil)]] as [string, string][]) : []),
    ...(brand.offSince && (brand.state === "OFF" || brand.state === "ENDED") ? ([["Off since", formatHostelDate(brand.offSince)]] as [string, string][]) : []),
  ];

  return (
    <div className="grid gap-4">
      {brand.paused ? (
        <Panel title="Switched off">
          <p className="text-[13.5px] text-muted-foreground">Our team switched it off. Contact us before paying.</p>
        </Panel>
      ) : settingUp || brand.payBy ? (
        <Progress brand={brand} onChanged={onChanged} price={price} />
      ) : null}
      {settingUp && brand.updates?.length ? (
        <Panel title="News from us">
          <NewsList news={brand.updates} />
        </Panel>
      ) : null}
      {brand.agreement ? null : <Agreement onSigned={onChanged} signed={null} />}
      {settingUp && brand.testers ? (
        <TestersPanel endpoint={OWNER_NATIVE} onChanged={onChanged} testers={brand.testers}>
          <p className="mb-3 text-[13.5px] text-muted-foreground">
            {brand.state === "PREVIEW" ? "They get a button in their portal that opens your new address. Nobody else sees it." : "Residents, guardians, cooks or wardens who try it with you. You are one already."}
          </p>
        </TestersPanel>
      ) : null}
      {settingUp || brand.paused || brand.payBy ? null : (
        <Panel title="Next payment">
          <Period brand={brand} onChanged={onChanged} price={price} />
        </Panel>
      )}
      <PaymentsPanel bills={brand.bills} documents={DOCUMENTS} payments={brand.payments ?? []} />
      <Panel action={<SoftBadge tone={STATES[brand.state].tone}>{STATES[brand.state].label}</SoftBadge>} title={brand.look.name || hostel}>
        <Facts of={facts} />
        <div className="mt-3 flex flex-wrap gap-2">
          {brand.app.storeUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={brand.app.storeUrl} rel="noreferrer" target="_blank">Google Play</a>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline">
            <Link href={builder}>See other packages</Link>
          </Button>
        </div>
      </Panel>
      <LookPanel endpoint={OWNER_NATIVE} hostel={hostel} key={JSON.stringify(brand.look)} now={brand.look} onSaved={onChanged} owner />
      {brand.host ? <AddressCheck host={brand.host} live={!settingUp} /> : null}
      {brand.mail.domain ? <MailCheck mail={brand.mail} onChanged={onChanged} /> : null}
      {brand.agreement ? <Agreement onSigned={onChanged} signed={brand.agreement} /> : null}
    </div>
  );
}

function Agreement({ onSigned, signed }: { onSigned: () => void; signed: Brand["agreement"] }) {
  const endpoint = `${OWNER_NATIVE}/agreement`;
  const nepali = useGuideLang() === "ne";
  const text = usePortalResource<{ agreement: { hash: string; intro: string; terms: { heading: string; points: string[] }[]; title: string } }>(signed ? null : endpoint);
  const words = text.data?.agreement;

  if (signed) {
    return (
      <Panel title="Agreement">
        <div className="flex flex-wrap items-center justify-between gap-3 text-[13.5px]">
          <p>
            Signed by <span className="font-semibold">{signed.signerName}</span>, {formatHostelDate(signed.signedAt)}
          </p>
          <Button
            onClick={() =>
              void downloadFile({
                fileName: `Native-Branding-Agreement-${signed.refCode.replace(/\//g, "-")}.pdf`,
                label: "Agreement",
                mimeType: "application/pdf",
                url: `${endpoint}?format=pdf`,
              })
            }
            size="sm"
            variant="outline"
          >
            Download
          </Button>
        </div>
      </Panel>
    );
  }

  return (
    <div className="scroll-mt-24" id="agreement">
    <Panel action={<GuideLangSwitch />} title="Agreement">
      {words ? (
        <div className="grid gap-4">
          <AgreementText
            english={!nepali}
            words={nepali ? { intro: NATIVE_AGREEMENT_INTRO_NE, terms: nativeAgreementInNepali(words.terms), title: words.title } : words}
          />
          <SignAgreement endpoint={endpoint} hash={words.hash} onSigned={onSigned} />
        </div>
      ) : (
        <div className="h-40 animate-pulse rounded-2xl bg-muted" />
      )}
    </Panel>
    </div>
  );
}

/** Where it stands, and the one thing to do now. */
function Progress({ brand, onChanged, price }: { brand: Brand; onChanged: () => void; price: NativePrice }) {
  const steps = nativeProgress(brand);
  const setup = brand.bills.filter((bill) => bill.kind === "NATIVE_SETUP");
  const pay = (
    <div className="grid gap-3">
      {setup.map((bill) => (
        <BillRow bill={bill} key={bill.invoiceNumber} />
      ))}
      {brand.setupDue ? <PaySetup amount={brand.setupDue} onBilled={onChanged} rest={Boolean(brand.approved || brand.testOver)} /> : null}
    </div>
  );

  return (
    <Panel action={<SoftBadge tone={STATES[brand.state].tone}>{STATES[brand.state].label}</SoftBadge>} title="Your way to live">
      <ProgressList
        action={{
          live: <p className="text-[13.5px]">The setup is paid. We finish the last steps, and you get a mail that day.</p>,
          period: (
            <div className="grid gap-3">
              <p className="text-[13.5px] font-semibold">Pay by {formatHostelDate(brand.payBy)}</p>
              <Period brand={brand} onChanged={onChanged} price={price} />
            </div>
          ),
          rest: pay,
          start: brand.agreement ? (
            pay
          ) : (
            <Button asChild size="sm">
              <a href="#agreement">Read and sign</a>
            </Button>
          ),
          test: <Trial brand={brand} onChanged={onChanged} />,
        }}
        steps={steps}
      />
    </Panel>
  );
}

/** Their days to try it: a yes, or what is wrong. */
function Trial({ brand: { host, problem: told, testEnds }, onChanged }: { brand: Brand; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [words, setWords] = useState<string | null>(null);

  async function say(path: "approve" | "problem", body?: object) {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(`${OWNER_NATIVE}/${path}`, { body: body && JSON.stringify(body), method: "POST" });
      setWords(null);
      onChanged();
    } catch (error) {
      setMessage(problem(error, "Could not send. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 text-[13.5px]">
      {told ? (
        <p className="rounded-lg bg-muted/60 p-3"><span className="font-semibold">You told us on {formatHostelDate(told.at)}:</span> {told.text}</p>
      ) : testEnds ? (
        <p className="font-semibold">Try it until {formatHostelDate(testEnds)}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void say("approve")} size="sm">Approve</Button>
        {host ? (
          <Button asChild size="sm" variant="outline">
            <a href={`https://${host}`} rel="noreferrer" target="_blank">Open {host}</a>
          </Button>
        ) : null}
        {words === null ? <Button disabled={busy} onClick={() => setWords("")} size="sm" variant="ghost">Something is wrong</Button> : null}
      </div>
      {words === null ? null : (
        <form
          className="grid gap-3 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-top-1"
          onSubmit={(event) => {
            event.preventDefault();
            void say("problem", { message: words.trim() });
          }}
        >
          <TextArea label="What is wrong?" name="problem" onChange={(event) => setWords(event.target.value.slice(0, 1000))} value={words} />
          <div className="flex gap-2">
            <Button disabled={busy || words.trim().length < 3} size="sm" type="submit">Send</Button>
            <Button disabled={busy} onClick={() => setWords(null)} size="sm" type="button" variant="ghost">Cancel</Button>
          </div>
        </form>
      )}
      <Message value={message} />
    </div>
  );
}

/** Half of the setup fee, or the rest: its bill is made on the press, and the checkout opens on it. */
function PaySetup({ amount, onBilled, rest }: { amount: number; onBilled: () => void; rest: boolean }) {
  const { busy, overlay, start } = useCheckoutHandoff();
  const [making, setMaking] = useState(false);
  const [message, setMessage] = useState("");

  async function pay() {
    setMaking(true);
    setMessage("");
    try {
      const { bill } = await browserApi<{ bill: Bill }>(`${OWNER_NATIVE}/bill`, { body: JSON.stringify({ kind: "setup" }), method: "POST" });
      await start({ endpoint: checkoutOf(bill), onClose: onBilled });
    } catch (error) {
      setMessage(problem(error, "Could not make the bill."));
    } finally {
      setMaking(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
      <div className="text-[13.5px]">
        <p className="font-semibold">{rest ? "The rest of the setup" : "Setup, first half"}</p>
        <p className="text-muted-foreground">{rupees(amount)}</p>
      </div>
      <Button disabled={busy || making} onClick={() => void pay()}>
        Pay
      </Button>
      <Message value={message} />
      {overlay}
    </div>
  );
}

const checkoutOf = (bill: Pick<Bill, "invoiceNumber">) => `/api/v1/hostel-admin/billing/checkout?invoiceNumber=${encodeURIComponent(bill.invoiceNumber)}`;

function BillRow({ bill }: { bill: Bill }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
      <div className="text-[13.5px]">
        <p className="font-semibold">{billName(bill)}</p>
        <p className="text-muted-foreground">
          {rupees(bill.amountDue)}
          {bill.dueAt ? `, pay by ${formatHostelDate(bill.dueAt)}` : ""}
        </p>
      </div>
      {bill.inReview ? (
        <SoftBadge tone="blue">Payment being checked</SoftBadge>
      ) : (
        <CheckoutHandoffButton endpoint={checkoutOf(bill)} hint={false} label="Pay" />
      )}
    </div>
  );
}

/** On Plan billing, where the reminders lead: what waits for Native Branding. Nothing for anybody but the owner. */
export function NativeBills() {
  const brand = usePortalResource<OwnerNative>(OWNER_NATIVE).data?.brand;
  if (!brand?.bills.length || brand.paused) return null;

  return (
    <Panel title="Native Branding">
      <div className="grid gap-3">
        {brand.bills.map((bill) => (
          <BillRow bill={bill} key={bill.invoiceNumber} />
        ))}
      </div>
    </Panel>
  );
}

/** The length to pay for, and its bill. Picking another length replaces an unpaid bill. */
function Period({ brand, onChanged, price }: { brand: Brand; onChanged: () => void; price: NativePrice }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const open = brand.bills.find((bill) => bill.kind === "NATIVE");

  async function choose(cycle: string) {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(`${OWNER_NATIVE}/bill`, { body: JSON.stringify({ cycle }), method: "POST" });
      onChanged();
    } catch (error) {
      setMessage(problem(error, "Could not make the bill."));
    } finally {
      setBusy(false);
    }
  }

  return (
      <div className="grid gap-3">
        <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Pay for">
          {Object.entries(CYCLES).map(([cycle, label]) => (
            <button
              aria-pressed={open?.cycle === cycle}
              className={cn(
                "rounded-lg border border-border p-3 text-left text-[13.5px] transition-colors hover:bg-muted/60 disabled:opacity-60",
                open?.cycle === cycle && "border-brand-teal bg-brand-teal/5",
              )}
              disabled={busy || open?.cycle === cycle || open?.inReview}
              key={cycle}
              onClick={() => void choose(cycle)}
              type="button"
            >
              <span className="block font-semibold">{label}</span>
              <span className="text-muted-foreground">{rupees(price[cycle as keyof typeof CYCLES])}</span>
            </button>
          ))}
        </div>
        {open ? <BillRow bill={open} /> : null}
        <Message value={message} />
      </div>
  );
}

/** The one record their people add for the address, and whether it works. */
function AddressCheck({ host, live }: { host: string; live: boolean }) {
  const [address, setAddress] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function check() {
    setBusy(true);
    setMessage("");
    try {
      setAddress((await browserApi<{ address: Address }>(`${OWNER_NATIVE}/address/check`, { method: "POST" })).address);
    } catch (error) {
      setMessage(problem(error, "Could not check the address."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel action={address ? <SoftBadge tone={address.ready ? "green" : "amber"}>{address.ready ? "Working" : "Not ready"}</SoftBadge> : null} title="Address">
      <div className="grid gap-4">
        {isOurNativeAddress(host) ? (
          <p className="font-semibold break-words">{host}</p>
        ) : (
          <>
            {live ? null : <p className="text-[13.5px] text-muted-foreground">Add this record where your domain is managed.</p>}
            <DnsRecord record={address?.record ?? { name: host, type: "CNAME", value: `clients.${new URL(PLATFORM_SITE_URL).host}` }} />
          </>
        )}
        {address?.problem ? <p className="text-[13px] text-muted-foreground">{address.problem}</p> : null}
        <Message value={message} />
        <div>
          <Button disabled={busy} onClick={() => void check()} size="sm" variant="outline">Check</Button>
        </div>
      </div>
    </Panel>
  );
}

function MailCheck({ mail, onChanged }: { mail: Mail; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [label, tone] = MAIL_STATUS[mail.status || "PENDING"];

  async function check() {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(`${OWNER_NATIVE}/mail/check`, { method: "POST" });
      onChanged();
    } catch (error) {
      setMessage(problem(error, "Could not check the mail domain."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel action={<SoftBadge tone={tone}>{label}</SoftBadge>} title="Mail">
      <div className="grid gap-4">
        {mail.records.map((record) => <DnsRecord key={`${record.type} ${record.name}`} record={record} />)}
        <Message value={message} />
        <div>
          <Button disabled={busy} onClick={() => void check()} size="sm" variant="outline">Check</Button>
        </div>
      </div>
    </Panel>
  );
}
