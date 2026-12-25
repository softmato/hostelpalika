"use client";

import { isNativeHost, isOurNativeAddress, NATIVE_APP_PREFIX } from "@hostel/shared/plans/native-brand";
import { type ReactNode, useEffect, useId, useState } from "react";

import type { Built } from "@/app/_components/public-native-branding-page";
import { CheckCircle2 } from "@/components/icons";
import { browserApi } from "@/lib/browser-api";
import { platformEndpoints } from "@/lib/platform-endpoints";
import { cn } from "@/lib/utils";

type Free = { free: boolean; why: string };

/** Whether a name can still be had, asked once somebody stops typing. Null: not known yet. */
function useFree(name: string, address = false) {
  const [answer, setAnswer] = useState<{ name: string } & Free>();

  useEffect(() => {
    if (!name) return;
    const timer = window.setTimeout(() => {
      browserApi<Free>(platformEndpoints.nativeName(name, address))
        .then((free) => setAnswer({ name, ...free }))
        .catch(() => {}); // Not asked now: the server asks again when it is sent.
    }, 400);
    return () => window.clearTimeout(timer);
  }, [address, name]);

  return answer?.name === name ? answer : null;
}

/** A name with the part around it that is fixed. */
function NameField({ after, before, hint, label, onChange, placeholder, state, value }: { after?: string; before?: string; hint: ReactNode; label: string; onChange: (value: string) => void; placeholder?: string; state: Free | null; value: string }) {
  const id = useId();
  const wrong = state?.free === false;

  return (
    <div className="grid gap-1.5 rounded-2xl bg-muted/50 p-4 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-top-1">
      <label className="text-[13.5px] font-semibold" htmlFor={id}>{label}</label>
      <span className={cn("flex h-11 items-center rounded-lg border border-border bg-background px-3 text-[14.5px] focus-within:ring-3 focus-within:ring-ring/50", wrong && "border-destructive")}>
        {before ? <span className="shrink-0 text-muted-foreground">{before}</span> : null}
        <input
          aria-describedby={`${id}-hint`}
          aria-invalid={wrong}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          className={cn("h-full min-w-0 bg-transparent font-medium outline-none", after ? "[field-sizing:content] max-w-full min-w-12" : "flex-1")}
          id={id}
          onChange={(event) => onChange(event.target.value.toLowerCase().trim())}
          placeholder={placeholder}
          spellCheck={false}
          value={value}
        />
        {after ? <span className="min-w-0 flex-1 truncate text-muted-foreground">{after}</span> : null}
        {state?.free ? <CheckCircle2 className="ml-2 size-4.5 shrink-0 text-primary motion-safe:animate-in motion-safe:duration-150 motion-safe:zoom-in-75" /> : null}
      </span>
      <span aria-live="polite" className={cn("text-[13px]", wrong ? "text-destructive" : "text-muted-foreground")} id={`${id}-hint`}>
        {wrong ? state.why : <>{state?.free ? <span className="font-medium text-foreground">You can have this one. </span> : null}{hint}</>}
      </span>
    </div>
  );
}

/** The address they would like: a name under ours, or one on their own domain. */
export function AddressField({ built }: { built: Built }) {
  const { address, host } = built.pkg;
  const name = address === "ours" && host ? host.split(".")[0] : "";
  const state = useFree(name, true);
  const typed = built.names.own ?? "";
  const wrong = address === "own" && typed !== "" && (!isNativeHost(typed) || isOurNativeAddress(typed));

  return address === "ours" ? (
    <NameField after={`.${built.ourHost}`} hint="Small letters, numbers and dashes." key="ours" label="The name you want" onChange={(ours) => built.setNames({ ours: ours.replace(/[^a-z0-9-]/g, "").slice(0, 40) })} placeholder="yourhostel" state={state} value={built.names.ours ?? name} />
  ) : (
    <NameField hint="Leave it empty if you have no domain yet. We help you with it." key="own" label="The address you want" onChange={(own) => built.setNames({ own: own.replace(/^https?:\/\/|\/.*$/g, "").slice(0, 253) })} placeholder="portal.yourhostel.com" state={wrong ? { free: false, why: "Write the whole address, like portal.yourhostel.com." } : null} value={typed} />
  );
}

/** The app's id on Google Play. Ours comes first, and theirs is the rest. */
export function AppIdField({ built, label = "Your app's ID on Google Play" }: { built: Built; label?: string }) {
  const { appId } = built;

  return <NameField before={NATIVE_APP_PREFIX} hint="Choose it well. It can never change." label={label} onChange={(app) => built.setNames({ app: app.replace(/[^a-z0-9]/g, "").slice(0, 31) })} placeholder="yourhostel" state={useFree(appId)} value={appId} />;
}
