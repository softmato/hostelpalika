"use client";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { DEFAULT_HOSTEL_THEME, hostelTheme } from "@hostel/shared/brand/themes";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { isOurNativeAddress, NATIVE_CYCLE_NAMES, NATIVE_NAME_MAX, NATIVE_PART_NAMES, type NativeFile, type NativeList, type NativePackage, type NativePictures } from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import type { OwnerNative } from "@/app/_components/native-branding-panel";
import { NativeIntro } from "@/app/_components/native-intro";
import { carriedPackage, dropCarried, UploadPackage } from "@/app/_components/native-package-file";
import { SAMPLE_LOOK } from "@/app/_components/native-screen";
import { problem } from "@/app/_components/platform-native-branding-page";
import { type Built, NativeBrandingBody, PackageCard, useNativePackage } from "@/app/_components/public-native-branding-page";
import { TextArea } from "@/app/_components/shared-ui";
import { ArrowLeft, CheckCircle2 } from "@/components/icons";
import { SupportSessionBanner } from "@/components/support-session-banner";
import { Button } from "@/components/ui/button";
import { browserApi } from "@/lib/browser-api";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import { toast } from "@/stores/toast-store";

type Branding = { branding: { logoAssetId?: string | null; logoUrl: string | null; theme: string } };

const OWNER_NATIVE = platformEndpoints.ownerNativeBranding;
const MESSAGE_MAX = 1000;

/** What the page opens with: what they sent last, what they have, or their hostel as it is. */
function startOf({ brand, hostelName, request }: OwnerNative, theme?: string): NativePackage & { message?: string } {
  const name = hostelName.slice(0, NATIVE_NAME_MAX);
  if (request) return request;

  return {
    address: brand?.host && isOurNativeAddress(brand.host) ? "ours" : "own",
    // Our own green is what they already have: a hostel with no colour of its own starts from the sample's.
    color: brand?.look.color || (theme && theme !== DEFAULT_HOSTEL_THEME ? hostelTheme(theme).light.accent : SAMPLE_LOOK.color),
    cycle: brand?.cycle ?? "monthly",
    name: brand?.look.name || name,
    parts: brand?.parts ?? [],
  };
}

/** The logo and icon they sent last, what they have, or their Custom Branding's logo. */
function picturesOf({ brand, request }: OwnerNative, branding?: Branding["branding"]): NativePictures {
  const [icon, logo] = [request?.iconAssetId ? request : brand?.look, [request, brand?.look, branding].find((one) => one?.logoAssetId)];

  return { iconAssetId: icon?.iconAssetId ?? undefined, iconUrl: icon?.iconUrl ?? undefined, logoAssetId: logo?.logoAssetId ?? undefined, logoUrl: logo?.logoUrl ?? undefined };
}

/**
 * `/{slug}/admin/native-branding`: the public page's package builder inside the portal, filled
 * with the hostel's own name, logo and colour, and sent to us from here. Nothing on it leads
 * to our public pages, which a client's own address does not have. Go: `nativebranding/request.go`.
 */
export function NativePackagePage({ adminBase, list }: { adminBase: string; list: NativeList }) {
  const native = usePortalResource<OwnerNative>(OWNER_NATIVE);
  const own = usePortalResource<Branding>("/api/v1/hostel-admin/branding");
  const router = useRouter();
  const back = `${adminBase}/settings?section=native-branding`;

  // Sent: back in the portal, where what they sent is shown. It is read first, so that page opens with it.
  async function sent() {
    await native.refreshAsync();
    toast.success(`Sent to ${PLATFORM_NAME}`);
    router.replace(back);
  }

  return (
    <PackageWindow back={back}>
      {native.data && own.state !== "loading" ? (
        <Package branding={own.data?.branding} data={native.data} kept={adminBase} list={list} onSent={sent} />
      ) : native.state === "error" ? (
        <p className="px-4 py-16 text-center text-muted-foreground" role="alert">{native.message}</p>
      ) : (
        <PackageLoading />
      )}
    </PackageWindow>
  );
}

/** The whole window, with one way back. */
export function PackageWindow({ back, children }: { back: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <SupportSessionBanner />
      <header className="sticky top-0 z-30 border-b border-border bg-background">
        <div className="mx-auto max-w-7xl px-2 py-2 sm:px-4">
          <Button asChild className="h-10 px-3" variant="ghost">
            <Link href={back}>
              <ArrowLeft className="size-4" /> Go back
            </Link>
          </Button>
        </div>
      </header>
      {children}
    </div>
  );
}

export function PackageLoading() {
  return (
    <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="h-72 animate-pulse rounded-2xl bg-muted" />
      <div className="h-72 animate-pulse rounded-2xl bg-muted lg:h-96" />
    </div>
  );
}

function Package({ branding, data, kept, list, onSent }: { branding?: Branding["branding"]; data: OwnerNative; kept: string; list: NativeList; onSent: () => Promise<void> }) {
  const [start] = useState(() => ({ ...startOf(data, branding?.theme), ...picturesOf(data, branding) }));
  const built = useNativePackage(list, kept, start);

  return (
    <PackageBuilder action="Send" built={built}>
      <Send built={built} data={data} onSent={onSent} />
    </PackageBuilder>
  );
}

/** The builder inside a portal. `children` is its last card, with the id `send`, and `action` the button that leads there. */
export function PackageBuilder({ action, built, children }: { action: string; built: Built; children: ReactNode }) {
  const [read, setRead] = useState<{ file: NativeFile; time: number }>();
  const fill = (file: NativeFile) => {
    built.fill(file);
    setRead((last) => ({ file, time: (last?.time ?? 0) + 1 }));
  };
  const carried = useEffectEvent(() => {
    const pkg = carriedPackage();
    if (pkg) fill(pkg);
    dropCarried();
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => carried());
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <main>
      <NativeIntro />
      <NativeBrandingBody
        action={
          <Button asChild className="h-9 rounded-full px-4">
            <a href="#send">{action}</a>
          </Button>
        }
        built={built}
        portal
        top={
          <>
            <UploadPackage className="h-11 px-4" onRead={fill} />
            {read ? <ReadFile file={read.file} key={read.time} /> : null}
          </>
        }
      >
        {children}
      </NativeBrandingBody>
    </main>
  );
}

/** What the file said, one thing after the other, so it is seen that the page took it. */
function ReadFile({ file }: { file: NativeFile }) {
  const found: [string, ReactNode][] = [
    ["name", <><span className="size-3.5 rounded-full" style={{ background: file.color }} />{file.name || "Your colour"}</>],
    ...[file.logo, file.icon].flatMap((picture, at): [string, ReactNode][] => (picture ? [[at ? "icon" : "logo", <><img alt="" className="size-5 rounded object-contain" src={picture.url} />{at ? "App icon" : "Logo"}</>]] : [])),
    ["address", file.host ?? (file.address === "ours" ? "A name under ours" : "Your own domain")],
    ...file.parts.map((part): [string, ReactNode] => [part, NATIVE_PART_NAMES[part]]),
    ["cycle", `Pay for ${NATIVE_CYCLE_NAMES[file.cycle]}`],
  ];

  return (
    <div className="w-full" role="status">
      <p className="flex items-center gap-1.5 text-[13.5px] font-medium motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in">
        <CheckCircle2 className="size-4 text-primary motion-safe:animate-in motion-safe:duration-200 motion-safe:zoom-in-50" /> Filled in from your file
      </p>
      <ul className="mt-2.5 flex flex-wrap gap-1.5">
        {found.map(([key, value], at) => (
          <li
            className="flex h-8 max-w-full items-center gap-1.5 truncate rounded-full border border-border bg-card px-3 text-[13px] motion-safe:animate-in motion-safe:duration-300 motion-safe:ease-out motion-safe:fill-mode-both motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
            key={key}
            style={{ animationDelay: `${120 + at * 45}ms` }}
          >
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Send({ built, data: { hostelName, request }, onSent }: { built: Built; data: OwnerNative; onSent: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await browserApi(`${OWNER_NATIVE}/request`, { body: JSON.stringify({ ...built.pkg, ...built.pictureIds, message: built.message.trim() }), method: "POST" });
      built.forget();
      await onSent(); // leaves this page, so the button stays busy
    } catch (caught) {
      setError(problem(caught, "Could not send. Try again."));
      setBusy(false);
    }
  }

  return (
    <PackageCard built={built} id="send" title={`Send it to ${PLATFORM_NAME}`}>
      <form className="grid gap-4" onSubmit={(event) => void send(event)}>
        {request ? (
          <p className="flex gap-2 rounded-xl bg-muted/60 p-3.5 text-[14px] leading-6" role="status">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" />
            <span>
              <span className="font-semibold">Sent on {formatHostelDate(request.sentAt)}.</span> We look at it and send you a mail. Change anything here and send it again.
            </span>
          </p>
        ) : null}
        <TextArea label="Anything else we should know?" name="message" onChange={(event) => built.setMessage(event.target.value.slice(0, MESSAGE_MAX))} value={built.message} />
        <p className="text-[13.5px] text-muted-foreground">For {hostelName} and all its branches.</p>
        {error ? <p className="text-[13.5px] text-destructive" role="alert">{error}</p> : null}
        <Button className="h-11 justify-self-start px-6" disabled={busy} type="submit">
          {busy ? "Sending" : request ? "Send again" : `Send to ${PLATFORM_NAME}`}
        </Button>
      </form>
    </PackageCard>
  );
}
