"use client";

import { NATIVE_NAME_MAX, type NativeAsked, type NativeList } from "@hostel/shared/plans/native-brand";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";

import { type Hostel, Message } from "@/app/_components/core-portal-shared";
import { AppIdField } from "@/app/_components/native-name-field";
import { PackageBuilder, PackageLoading, PackageWindow } from "@/app/_components/native-package-page";
import { SAMPLE_LOOK } from "@/app/_components/native-screen";
import { HOME, type NativeBrand, problem } from "@/app/_components/platform-native-branding-page";
import { SearchField } from "@/app/_components/portal-dashboard-ui";
import { type Built, PackageCard, useNativePackage } from "@/app/_components/public-native-branding-page";
import { TextArea } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import { forgetKept, useKept } from "@/hooks/use-kept";
import { browserApi } from "@/lib/browser-api";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { useInvalidateResources, usePortalResource } from "@/lib/portal-query";

type Listed = { brands: NativeBrand[]; requests?: NativeAsked[] };

/**
 * `/platform/native-branding/new`: the owner's own package page, for any hostel (owner,
 * 2026-12-25). `?hostel=` opens it filled in with what that hostel's owner sent. Go:
 * `create` in `nativebranding/platform.go`.
 */
export function PlatformNativePackagePage({ list }: { list: NativeList }) {
  const wanted = useSearchParams().get("hostel");
  const { data, message, state } = usePortalResource<Listed>(platformEndpoints.nativeBrands, { errorMessage: "Could not load Native Branding." });

  return (
    <PackageWindow back={HOME}>
      {data ? (
        <Package asked={data.requests?.find((row) => row.hostel.id === wanted)} list={list} taken={data.brands.map((row) => row.hostel.id)} />
      ) : state === "error" ? (
        <p className="px-4 py-16 text-center text-muted-foreground" role="alert">{message}</p>
      ) : (
        <PackageLoading />
      )}
    </PackageWindow>
  );
}

function Package({ asked, list, taken }: { asked?: NativeAsked; list: NativeList; taken: string[] }) {
  const kept = `new:${asked?.id ?? ""}`;
  const built = useNativePackage(list, kept, asked?.package ?? { address: "ours", color: SAMPLE_LOOK.color, cycle: "monthly", name: "", parts: [] });

  return (
    <PackageBuilder action="Set up" built={built}>
      <SetUp asked={asked} built={built} kept={kept} taken={taken} />
    </PackageBuilder>
  );
}

/** Which hostel it is for, and the short name its app and files are kept under. */
function SetUp({ asked, built, kept, taken }: { asked?: NativeAsked; built: Built; kept: string; taken: string[] }) {
  const router = useRouter();
  const invalidate = useInvalidateResources();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const whose = `hostelpalika:native-hostel:${kept}`;
  const [{ hostel }, setWhose] = useKept<{ hostel: Pick<Hostel, "id" | "name"> | null }>("sessionStorage", whose, { hostel: asked?.hostel ?? null });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const found = usePortalResource<{ hostels: Hostel[] }>(search ? platformEndpoints.hostelList({ page: 1, pageSize: 6, search }) : null, {
    errorMessage: "Could not search hostels.",
    keepPrevious: true,
  });
  const rows = (search ? (found.data?.hostels ?? []) : []).filter((row) => !row.branchOf && !taken.includes(row.id));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!hostel || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { brand } = await browserApi<{ brand: NativeBrand }>(platformEndpoints.nativeBrands, {
        body: JSON.stringify({ ...built.pkg, ...built.pictureIds, hostelId: hostel.id, message: built.message.trim(), slug: built.appId }),
        method: "POST",
      });
      built.forget();
      forgetKept("sessionStorage", whose);
      invalidate(platformEndpoints.nativeBrands);
      router.push(`${HOME}/${brand.hostel.id}`);
    } catch (error) {
      setMessage(problem(error, "Could not set this up."));
      setBusy(false);
    }
  }

  return (
    <PackageCard built={built} id="send" title="Set it up">
      <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
        {hostel ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <p className="min-w-0 truncate text-[14px] font-semibold">{hostel.name}</p>
            <Button disabled={busy} onClick={() => setWhose({ hostel: null })} size="sm" type="button" variant="ghost">
              Change
            </Button>
          </div>
        ) : (
          <div className="grid gap-2">
            <SearchField onChange={setQuery} placeholder="Search hostels..." value={query} />
            {rows.map((row) => (
              <button
                className="rounded-lg border border-border px-3 py-2 text-left text-[14px] font-medium hover:bg-muted"
                key={row.id}
                onClick={() => {
                  setWhose({ hostel: { id: row.id, name: row.name } });
                  if (!built.look.name) built.setLook({ name: row.name.slice(0, NATIVE_NAME_MAX) });
                }}
                type="button"
              >
                {row.name}
                <span className="ml-2 text-[12.5px] font-normal text-muted-foreground">{row.location.area}</span>
              </button>
            ))}
            {search && found.state === "ready" && !rows.length ? <p className="text-[13.5px] text-muted-foreground">No main hostel without Native Branding has this name.</p> : null}
          </div>
        )}
        {/* With an Android app it is chosen there. Every client has one: their app and files are kept under it. */}
        {built.pkg.parts.includes("android") ? null : <AppIdField built={built} label="App ID, kept for a later app" />}
        <TextArea label="What they want, and what they do not want" name="message" onChange={(event) => built.setMessage(event.target.value.slice(0, 1000))} value={built.message} />
        <Message value={message} />
        <Button className="h-11 justify-self-start px-6" disabled={!hostel || built.appId.length < 3 || built.pkg.name.length < 2 || busy} type="submit">
          {busy ? "Setting up" : "Set up"}
        </Button>
      </form>
    </PackageCard>
  );
}
