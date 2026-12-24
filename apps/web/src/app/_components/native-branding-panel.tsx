"use client";

import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { NATIVE_AGREEMENT_INTRO_NE, nativeAgreementInNepali } from "@hostel/shared/constants/native-agreement-ne";
import { DEFAULT_NATIVE_PRICE, hasNativePart, NATIVE_INCLUDED_NAMES, nativePackageNames, nativePackagePrice, type NativePart, type NativePrice, type NativeState } from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { useState } from "react";

import { CheckoutHandoffButton } from "@/app/_components/checkout-handoff";
import { GuideLangSwitch, useGuideLang } from "@/app/_components/guide/guide-lang";
import { AgreementText, SignAgreement } from "@/app/_components/kyc-steps";
import { Laptop, type NativeLook, Phone } from "@/app/_components/native-screen";
import {
  type Address,
  type Bill,
  DnsRecord,
  type Look,
  LookPanel,
  type Mail,
  MAIL_STATUS,
  problem,
  rupees,
  STATES,
} from "@/app/_components/platform-native-branding-page";
import { SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { Panel } from "@/app/_components/shared-ui";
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

type Brand = {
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
  start: string | null;
  state: NativeState;
};

export type OwnerNative = { brand: Brand | null; hostelName: string; price: NativePrice };

const CYCLES = { monthly: "1 month", halfYearly: "6 months", annual: "1 year" };

export default function NativeBrandingPanel() {
  const resource = usePortalResource<OwnerNative>(OWNER_NATIVE);
  const data = resource.data;

  if (!data) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;

  return data.brand ? <Rented brand={data.brand} hostel={data.hostelName} onChanged={() => void resource.refresh()} price={data.price} /> : <Offer hostel={data.hostelName} />;
}

function Offer({ hostel }: { hostel: string }) {
  const list = { ...DEFAULT_NATIVE_PRICE, ...useSiteConfig().plans.native };
  // Their logo from Custom Branding, when they have one.
  const logo = usePortalResource<{ branding: { logoUrl: string | null } }>("/api/v1/hostel-admin/branding").data?.branding.logoUrl ?? null;
  const look: NativeLook = { color: "#1d5fd6", logo, name: hostel };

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
          <Button asChild className="mt-4" size="sm">
            <Link href="/native-branding">Build your package</Link>
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Rented({ brand, hostel, onChanged, price }: { brand: Brand; hostel: string; onChanged: () => void; price: NativePrice }) {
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
      <Panel action={<SoftBadge tone={STATES[brand.state].tone}>{STATES[brand.state].label}</SoftBadge>} title={brand.look.name || hostel}>
        <dl className="divide-y divide-border/60 text-[13.5px]">
          {facts.map(([label, value]) => (
            <div className="flex justify-between gap-4 py-2" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right font-medium break-words">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          {brand.app.storeUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={brand.app.storeUrl} rel="noreferrer" target="_blank">Google Play</a>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline">
            {/* On their own address this page is not there. */}
            <a href={`${PLATFORM_SITE_URL}/native-branding#build`} rel="noreferrer" target="_blank">See other packages</a>
          </Button>
        </div>
      </Panel>
      <Agreement onSigned={onChanged} signed={brand.agreement} />
      <Pay brand={brand} onChanged={onChanged} price={price} />
      <LookPanel endpoint={OWNER_NATIVE} hostel={hostel} key={JSON.stringify(brand.look)} now={brand.look} onSaved={onChanged} owner />
      {brand.host ? <AddressCheck host={brand.host} live={!settingUp} /> : null}
      {brand.mail.domain ? <MailCheck mail={brand.mail} onChanged={onChanged} /> : null}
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
  );
}

function BillRow({ bill }: { bill: Bill }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
      <div className="text-[13.5px]">
        <p className="font-semibold">{bill.kind === "NATIVE_SETUP" ? "Setup" : CYCLES[bill.cycle as keyof typeof CYCLES]}</p>
        <p className="text-muted-foreground">
          {rupees(bill.amountDue)}
          {bill.dueAt ? `, pay by ${formatHostelDate(bill.dueAt)}` : ""}
        </p>
      </div>
      {bill.inReview ? (
        <SoftBadge tone="blue">Payment being checked</SoftBadge>
      ) : (
        <CheckoutHandoffButton endpoint={`/api/v1/hostel-admin/billing/checkout?invoiceNumber=${encodeURIComponent(bill.invoiceNumber)}`} hint={false} label="Pay" />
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

/** The bills waiting, and the length to pay for next. Picking another length replaces an unpaid bill. */
function Pay({ brand, onChanged, price }: { brand: Brand; onChanged: () => void; price: NativePrice }) {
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

  if (brand.paused) {
    return (
      <Panel title="Payment">
        <p className="text-[13.5px] text-muted-foreground">Switched off by our team. Contact us before paying.</p>
      </Panel>
    );
  }

  return (
    <Panel title="Payment">
      <div className="grid gap-4">
        {brand.bills.map((bill) => (
          <BillRow bill={bill} key={bill.invoiceNumber} />
        ))}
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
        <Message value={message} />
      </div>
    </Panel>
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
        {live ? null : <p className="text-[13.5px] text-muted-foreground">Add this record where your domain is managed.</p>}
        <DnsRecord record={address?.record ?? { name: host, type: "CNAME", value: `clients.${new URL(PLATFORM_SITE_URL).host}` }} />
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
