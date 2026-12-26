"use client";

import { PLATFORM_NAME, PLATFORM_SITE_URL } from "@hostel/shared/brand/brand";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { NATIVE_AGREEMENT_INTRO_NE, nativeAgreementInNepali } from "@hostel/shared/constants/native-agreement-ne";
import { DEFAULT_NATIVE_PRICE, hasNativePart, isOurNativeAddress, NATIVE_INCLUDED_NAMES, nativePackageNames, nativePackagePrice, NATIVE_APP_PREFIX, NATIVE_CHANGE_NOTE, NATIVE_CYCLE_NAMES, NATIVE_PART_NAMES, NATIVE_PARTS, type NativeChange, nativeChanges, nativeDues, type NativeFlow, nativeHalf, type NativePart, type NativePrice, nativeProgress, type NativeRequest, nativeSettingUp, type NativeState, type NativeWork } from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { GuideLangSwitch, useGuideLang } from "@/app/_components/guide/guide-lang";
import { AgreementText, SignAgreement } from "@/app/_components/kyc-steps";
import { carryPackage, UploadPackage } from "@/app/_components/native-package-file";
import { type NativeLook, SAMPLE_LOOK } from "@/app/_components/native-screen";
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
import { type Bill, billName, DuesList, Facts, NewsList, PaymentsPanel, Preview, ProgressList, rupees, WorkList } from "@/app/_components/native-progress";
import { SoftBadge } from "@/app/_components/portal-dashboard-ui";
import { CheckoutHandoffButton, useCheckoutHandoff } from "@/app/_components/checkout-handoff";
import { Panel, TextArea } from "@/app/_components/shared-ui";
import { CheckCircle2 } from "@/components/icons";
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
  /** Our part of the way, and what of it is ready. */
  work?: NativeWork[];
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
      {data.request ? <Sent brand={data.brand} builder={builder} request={data.request} /> : null}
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

/** Where sending it lands: the package as we got it, what it costs, and what comes next. */
function Sent({ brand, builder, request }: { brand: Brand | null; builder: string; request: NativeRequest }) {
  const price = nativePackagePrice({ ...DEFAULT_NATIVE_PRICE, ...useSiteConfig().plans.native }, request.parts, request.address);

  return (
    <Panel action={<SoftBadge tone="amber">We are looking at it</SoftBadge>} title={brand ? "The change you asked for" : "Your package"}>
      <p className="mb-5 flex gap-2 rounded-xl bg-muted/60 p-3.5 text-[14px] leading-6">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" />
        <span>
          <span className="font-semibold">Sent on {formatHostelDate(request.sentAt)}.</span>{" "}
          {brand ? "We contact you soon, and tell you the price here. Until you say yes, everything stays as it is." : "Our team looks at it and contacts you soon."}
        </span>
      </p>
      <div className="grid items-center gap-8 lg:grid-cols-2">
        <Preview look={{ color: request.color, logo: request.logoUrl ?? null, name: request.name }} />
        <Facts
          of={[
            ...(brand ? ([["What changes", nativeChanges(brand, request).join("\n") || "Nothing yet"]] as [string, string][]) : []),
            ["Name", request.name],
            ["Colour", <span className="flex items-center gap-2" key="colour"><span className="size-4 rounded-full ring-1 ring-border" style={{ background: request.color }} />{request.color}</span>],
            ["Package", nativePackageNames(request.parts).join(", ")],
            ["Address", request.host ?? (request.address === "ours" ? `A name under ${new URL(PLATFORM_SITE_URL).host}` : "Your own domain")],
            ...(request.appId && !brand ? ([["App ID", `${NATIVE_APP_PREFIX}${request.appId}`]] as [string, string][]) : []),
            // What a change costs, we say first.
            ...(brand ? [] : ([["Price", `${rupees(price[request.cycle])} for ${CYCLES[request.cycle]}`], ...(price.setup ? [["Setup, paid once", rupees(price.setup)]] : [])] as [string, string][])),
            ...(request.message ? ([["You wrote", request.message]] as [string, string][]) : []),
          ]}
        />
      </div>
      <div className="mt-5 flex flex-wrap items-start gap-2">
        <Button asChild size="sm" variant="outline">
          <Link href={builder}>Change it</Link>
        </Button>
        <UploadHere builder={builder} />
      </div>
      {brand ? null : (
        <div className="mt-6 border-t border-border pt-5">
          <p className="mb-4 text-[14px] font-semibold">What happens next</p>
          <ProgressList steps={nativeProgress({ agreement: null, parts: request.parts, sent: true, setupFee: price.setup, setupFirst: nativeHalf(price.setup), state: "SETUP" })} />
          <p className="mt-6 mb-3 border-t border-border pt-5 text-[14px] font-semibold">What you pay, and when</p>
          <DuesList dues={nativeDues({ cycle: request.cycle, price }, true)} />
        </div>
      )}
    </Panel>
  );
}

/** Our price for a change they asked for: a yes or a no, and after a yes what is left to do. */
function Change({ brand, change, onChanged, price }: { brand: Brand; change: NativeChange; onChanged: () => void; price: NativePrice }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const cycle = brand.cycle ?? change.package.cycle;
  const now = price[cycle];
  const setup = brand.bills.filter((bill) => bill.kind === "NATIVE_SETUP");

  async function say(yes: boolean) {
    setBusy(true);
    setMessage("");
    try {
      await browserApi(`${OWNER_NATIVE}/change`, { body: JSON.stringify({ at: change.at, yes }), method: "POST" });
    } catch (error) {
      setMessage(problem(error, "Could not send. Try again."));
    } finally {
      setBusy(false);
      onChanged(); // also after a refusal: the price may have moved
    }
  }

  return (
    <Panel action={<SoftBadge tone="amber">{change.agreed ? "To pay" : "Your answer"}</SoftBadge>} title="The change you asked for">
      <div className="grid gap-4">
        <Facts
          of={[
            ["What changes", nativeChanges(brand, change.package).join("\n") || "Nothing"],
            ["To pay once", change.once ? rupees(change.once) : "Nothing"],
            [`Then for ${CYCLES[cycle]}`, now === change.price[cycle] ? `${rupees(change.price[cycle])}, as now` : `${rupees(change.price[cycle])}, now ${rupees(now)}`],
          ]}
        />
        {change.agreed ? (
          brand.agreement ? (
            <div className="grid gap-3">
              <p className="text-[13.5px] text-muted-foreground">The work starts the day you pay.</p>
              {setup.map((bill) => <BillRow bill={bill} key={bill.invoiceNumber} />)}
              {brand.setupDue ? <PaySetup amount={brand.setupDue} name="Your change" onBilled={onChanged} /> : null}
            </div>
          ) : (
            <Button asChild className="justify-self-start" size="sm"><a href="#agreement">Read and sign</a></Button>
          )
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={busy} onClick={() => void say(true)} size="sm">{change.once ? `Yes, for ${rupees(change.once)}` : "Yes, change it"}</Button>
            <Button disabled={busy} onClick={() => void say(false)} size="sm" variant="outline">No, keep it as it is</Button>
          </div>
        )}
        <Message value={message} />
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
        <Preview look={look} />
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
  const settingUp = nativeSettingUp(brand.state);
  const live = !settingUp;
  const more = NATIVE_PARTS.filter((part) => !hasNativePart(brand.parts, part));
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
      {brand.change && !brand.paused ? <Change brand={brand} change={brand.change} onChanged={onChanged} price={price} /> : null}
      {brand.paused ? (
        <Panel title="Switched off">
          <p className="text-[13.5px] text-muted-foreground">Our team switched it off. Contact us before paying.</p>
        </Panel>
      ) : settingUp || brand.payBy ? (
        <>
          <Progress brand={brand} onChanged={onChanged} price={price} />
          <Panel title="What you pay, and when">
            <DuesList dues={nativeDues({ ...brand, cycle: brand.cycle ?? "monthly", price })} />
          </Panel>
        </>
      ) : null}
      {settingUp && brand.updates?.length ? (
        <Panel title="News from us">
          <NewsList news={brand.updates} />
        </Panel>
      ) : null}
      {brand.agreement ? null : <Agreement onSigned={onChanged} signed={null} />}
      {settingUp && brand.state !== "OPEN" && brand.testers ? (
        <TestersPanel endpoint={OWNER_NATIVE} onChanged={onChanged} testers={brand.testers}>
          <p className="mb-3 text-[13.5px] text-muted-foreground">
            {brand.state !== "SETUP" ? "They get a button in their portal that opens your new address. Nobody else sees it." : "Residents, guardians, cooks or wardens who try it with you. You are one already."}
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
        <p className="mt-4 text-[13.5px] text-muted-foreground">
          {more.length ? <><span className="font-semibold text-foreground">You can add:</span> {more.map((part) => NATIVE_PART_NAMES[part]).join(", ")}. </> : null}
          {NATIVE_CHANGE_NOTE}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {brand.app.storeUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={brand.app.storeUrl} rel="noreferrer" target="_blank">Google Play</a>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline">
            <Link href={builder}>{more.length ? "Add or change" : "Change something"}</Link>
          </Button>
        </div>
      </Panel>
      <LookPanel built={brand.state !== "SETUP"} endpoint={OWNER_NATIVE} hostel={hostel} key={JSON.stringify(brand.look)} now={brand.look} onSaved={onChanged} owner />
      {brand.host ? <AddressCheck host={brand.host} live={live} /> : null}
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
      {brand.setupDue ? <PaySetup amount={brand.setupDue} name={brand.setupPaid ? "The rest of the setup" : brand.setupDue < brand.setupFee ? "Setup, first part" : "Setup"} onBilled={onChanged} /> : null}
    </div>
  );

  return (
    <Panel action={<SoftBadge tone={STATES[brand.state].tone}>{STATES[brand.state].label}</SoftBadge>} title="Your way to live">
      <ProgressList
        action={{
          live: <p className="text-[13.5px]">The setup is paid in full. You get a mail the day it goes live.</p>,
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
          work: brand.work?.length ? <WorkList work={brand.work} /> : null,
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

/** The next part of the setup fee: its bill is made on the press, and the checkout opens on it. */
function PaySetup({ amount, name, onBilled }: { amount: number; name: string; onBilled: () => void }) {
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
        <p className="font-semibold">{name}</p>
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
