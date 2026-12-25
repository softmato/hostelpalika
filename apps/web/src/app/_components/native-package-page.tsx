"use client";

import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { DEFAULT_HOSTEL_THEME, hostelTheme } from "@hostel/shared/brand/themes";
import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { isOurNativeAddress, NATIVE_NAME_MAX, type NativeList, type NativePackage } from "@hostel/shared/plans/native-brand";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";

import type { OwnerNative } from "@/app/_components/native-branding-panel";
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

type Branding = { branding: { logoUrl: string | null; theme: string } };

const OWNER_NATIVE = platformEndpoints.ownerNativeBranding;
const MESSAGE_MAX = 1000;

/** What the page opens with: the file they picked, what they sent last, what they have, or their hostel as it is. */
function startOf({ brand, hostelName, request }: OwnerNative, theme?: string): NativePackage {
  const name = hostelName.slice(0, NATIVE_NAME_MAX);
  const carried = carriedPackage();
  if (carried) return { ...carried, name: carried.name || name };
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

/**
 * `/{slug}/admin/native-branding`: the public page's package builder inside the portal, filled
 * with the hostel's own name, logo and colour, and sent to us from here. Nothing on it leads
 * to our public pages, which a client's own address does not have. Go: `nativebranding/request.go`.
 */
export function NativePackagePage({ adminBase, list }: { adminBase: string; list: NativeList }) {
  const native = usePortalResource<OwnerNative>(OWNER_NATIVE);
  const own = usePortalResource<Branding>("/api/v1/hostel-admin/branding");

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <SupportSessionBanner />
      <header className="sticky top-0 z-30 border-b border-border bg-background">
        <div className="mx-auto max-w-7xl px-2 py-2 sm:px-4">
          <Button asChild className="h-10 px-3" variant="ghost">
            <Link href={`${adminBase}/settings?section=native-branding`}>
              <ArrowLeft className="size-4" /> Go back
            </Link>
          </Button>
        </div>
      </header>
      {native.data && own.state !== "loading" ? (
        <Package branding={own.data?.branding} data={native.data} list={list} onSent={native.refresh} />
      ) : native.state === "error" ? (
        <p className="px-4 py-16 text-center text-muted-foreground" role="alert">{native.message}</p>
      ) : (
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="h-72 animate-pulse rounded-2xl bg-muted" />
          <div className="h-72 animate-pulse rounded-2xl bg-muted lg:h-96" />
        </div>
      )}
    </div>
  );
}

function Package({ branding, data, list, onSent }: { branding?: Branding["branding"]; data: OwnerNative; list: NativeList; onSent: () => void }) {
  const [start] = useState(() => startOf(data, branding?.theme));
  const built = useNativePackage(list, start, data.brand?.look.logoUrl ?? branding?.logoUrl ?? null);
  const [filled, setFilled] = useState(false);

  useEffect(dropCarried, []);

  return (
    <main>
      <NativeBrandingBody
        action={
          <Button asChild className="h-9 rounded-full px-4">
            <a href="#send">Send</a>
          </Button>
        }
        built={built}
        portal
        top={
          <>
            <UploadPackage
              className="h-11 px-4"
              onRead={(pkg) => {
                built.fill(pkg);
                setFilled(true);
              }}
            />
            {filled ? (
              <p className="flex w-full items-center gap-1.5 text-[13.5px] text-muted-foreground" role="status">
                <CheckCircle2 className="size-4 text-primary" /> Filled in from your file
              </p>
            ) : null}
          </>
        }
      >
        <Send built={built} data={data} onSent={onSent} />
      </NativeBrandingBody>
    </main>
  );
}

function Send({ built, data: { hostelName, request }, onSent }: { built: Built; data: OwnerNative; onSent: () => void }) {
  const [message, setMessage] = useState(request?.message ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await browserApi(`${OWNER_NATIVE}/request`, { body: JSON.stringify({ ...built.pkg, message: message.trim() }), method: "POST" });
      onSent();
    } catch (caught) {
      setError(problem(caught, "Could not send. Try again."));
    } finally {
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
              <span className="font-semibold">Sent on {formatHostelDate(request.sentAt)}.</span> We will call you and guide you. Change anything here and send it again.
            </span>
          </p>
        ) : null}
        <TextArea label="What do you want, and what do you not want?" name="message" onChange={(event) => setMessage(event.target.value.slice(0, MESSAGE_MAX))} value={message} />
        <p className="text-[13.5px] text-muted-foreground">For {hostelName} and all its branches.</p>
        {error ? <p className="text-[13.5px] text-destructive" role="alert">{error}</p> : null}
        <Button className="h-11 justify-self-start px-6" disabled={busy} type="submit">
          {busy ? "Sending" : request ? "Send again" : `Send to ${PLATFORM_NAME}`}
        </Button>
      </form>
    </PackageCard>
  );
}
