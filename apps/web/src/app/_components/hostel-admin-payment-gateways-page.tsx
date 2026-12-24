"use client";

import { formatHostelDate } from "@hostel/shared/calendar/bs";
import { PAYMENT_WAYS } from "@hostel/shared/constants/payment-ways";
import type { FonepaySharing } from "@hostel/shared/utils/fonepay-setup";

import { AlertTriangle, KeyRound, Pencil, ShieldCheck, Trash2, Zap } from "@/components/icons";
import { memo, useCallback, useState, type FormEvent } from "react";

import { FonepaySetup } from "@/app/_components/fonepay-setup";
import { EmptyState, Input, LoadingRows } from "@/app/_components/shared-ui";
import { Chip, ShareBar } from "@/app/_components/hostel-admin-page-ui";
import { PinBoxes } from "@/components/pin-boxes";
import { WalletMark } from "@/components/wallet-mark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { Message, PageHeader, field } from "./portal-shared";

/**
 * Online checkout setup, one card per provider (target §11.8 and §6.7, item 6.6).
 *
 * Every provider is shown whether or not it is configured, so this reads as a
 * list of what the hostel *could* accept rather than a list of what somebody
 * already set up. An owner who has never opened it sees three cards and what
 * each one needs from their bank.
 *
 * **A stored key is never displayed, only replaced.** The server returns a
 * fingerprint and a date; there is no reveal endpoint and none can be added
 * without changing that signature. Leaving the key field blank keeps whatever is
 * stored, which is what an owner editing a merchant code will always do.
 *
 * **Fonepay is its own guided setup** (`fonepay-setup.tsx`), because a hostel
 * cannot fill in a form for it: the bank wants our public key first and only then
 * sends a login. eSewa and Khalti take a code and a key, so they share the card
 * here; both are built but hidden until their merchant keys exist
 * (`SHOWN_GATEWAYS`). Any change to where payments go asks for the PIN, which the
 * server checks again before writing.
 */

/** The providers this page shows. Add "ESEWA" / "KHALTI" back once their keys exist. */
const SHOWN_GATEWAYS: readonly GatewayConfig["provider"][] = ["FONEPAY"];

type SecretView = {
  configured: boolean;
  fingerprint: string | null;
  rotatedAt: string | null;
};

type GatewayHealthStatus = "DEGRADED" | "FAILING" | "HEALTHY" | "QUIET" | "UNKNOWN";

export type GatewayConfig = {
  accountKind: "MERCHANT" | "PERSONAL";
  blockedReason: string | null;
  enabled: boolean;
  enabledAt: string | null;
  health: { detail: string | null; status: GatewayHealthStatus } | null;
  lastEventAt: string | null;
  merchantCode: string | null;
  mode: "LIVE" | "SANDBOX";
  /** Fonepay's API password, described never returned. Null for other providers. */
  password: SecretView | null;
  payable: boolean;
  provider: "ESEWA" | "FONEPAY" | "KHALTI";
  /** Fonepay's public key (base64 SPKI), for the owner to send their bank. */
  publicKey: string | null;
  secret: SecretView;
  /** Fonepay only: one setup used by several of the owner's branches. */
  sharing?: FonepaySharing | null;
  /** Fonepay's API username, described never returned. Null for other providers. */
  username: SecretView | null;
};

/**
 * How each verdict reads on the screen.
 *
 * `FAILING` gets destructive styling and the plainest wording available, because
 * it means residents are trying to pay and cannot — the one state where a
 * softened phrase costs the owner a month of rent.
 */
const HEALTH_STYLE: Record<
  Exclude<GatewayHealthStatus, "UNKNOWN">,
  { className: string; label: string }
> = {
  DEGRADED: {
    className: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
    label: "Some payments are failing",
  },
  FAILING: {
    className: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
    label: "Payments are not going through",
  },
  HEALTHY: {
    className: "bg-role-team-soft text-role-team",
    label: "Working",
  },
  QUIET: {
    className: "bg-muted text-muted-foreground",
    label: "No payments lately",
  },
};

function HealthBanner({ health }: { health: GatewayConfig["health"] }) {
  if (!health || health.status === "UNKNOWN") {
    return null;
  }

  const style = HEALTH_STYLE[health.status];

  return (
    <div className={cn("rounded-xl px-3 py-2.5 text-[13px]", style.className)}>
      <p className="flex items-center gap-2 font-semibold">
        {health.status === "HEALTHY" ? (
          <ShieldCheck aria-hidden="true" className="size-4" />
        ) : (
          <AlertTriangle aria-hidden="true" className="size-4" />
        )}
        {style.label}
      </p>
      {health.detail ? <p className="mt-1 leading-5">{health.detail}</p> : null}
    </div>
  );
}

const PROVIDER_COPY: Record<
  CardProvider,
  {
    help: string;
    merchantLabel: string | null;
    name: string;
    secretLabel: string;
    where: string;
  }
> = {
  ESEWA: {
    help: "Residents pay on eSewa's own screen and the invoice settles itself — no screenshot, no approval.",
    merchantLabel: "Product code",
    name: "eSewa",
    secretLabel: "Secret key",
    where: "From your eSewa merchant account. Test mode works today with eSewa's public test merchant — leave both fields blank for that.",
  },
  KHALTI: {
    help: "Residents pay on Khalti's own screen and the invoice settles itself.",
    merchantLabel: null,
    name: "Khalti",
    secretLabel: "Secret key",
    where: "From your Khalti merchant dashboard. Khalti identifies you by this key alone, so there is no merchant code to enter.",
  },
};

type CardProvider = Exclude<GatewayConfig["provider"], "FONEPAY">;

function SecretState({ secret }: { secret: SecretView }) {
  if (!secret.configured) {
    return (
      <p className="text-[12px] text-muted-foreground">
        No key stored yet. Test mode does not need one.
      </p>
    );
  }

  return (
    <p className="flex items-center gap-1.5 text-[12px] font-semibold text-role-team">
      <KeyRound aria-hidden="true" className="size-3.5" />
      Key installed · {secret.fingerprint}
      {secret.rotatedAt
        ? ` · replaced ${formatHostelDate(secret.rotatedAt)}`
        : ""}
    </p>
  );
}

function GatewayCard({
  config,
  onDelete,
  onSave,
  saving,
}: {
  config: GatewayConfig & { provider: CardProvider };
  onDelete: (provider: GatewayConfig["provider"]) => void;
  /** `true` when the server took it, so the dialog can close. */
  onSave: (body: Record<string, unknown>) => Promise<boolean>;
  saving: boolean;
}) {
  const copy = PROVIDER_COPY[config.provider];
  const [open, setOpen] = useState(false);
  /** A save that changes where payments go waits here for the PIN. */
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [pin, setPin] = useState("");
  const set = config.secret.configured || Boolean(config.merchantCode);
  // The app's gateway screen counts the same steps.
  const steps = [config.accountKind === "MERCHANT", config.secret.configured, config.mode === "LIVE", config.enabled];
  const ready = steps.filter(Boolean).length;

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setPending(null);
      setPin("");
    }
  };

  const send = useCallback(
    (body: Record<string, unknown>) =>
      void onSave(body).then((ok) => {
        if (ok) {
          close(false);
        } else {
          setPin("");
        }
      }),
    [onSave],
  );

  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const secret = field(form, "secret");
      const merchantCode = field(form, "merchantCode");
      const body: Record<string, unknown> = {
        accountKind: config.accountKind,
        enabled: form.get("enabled") === "on",
        merchantCode,
        mode: form.get("mode") === "LIVE" ? "LIVE" : "SANDBOX",
        provider: config.provider,
        // Omitted rather than sent empty: an empty field means "leave the stored
        // value alone", which is what an owner editing a merchant code intends.
        ...(secret ? { secret } : {}),
      };
      const changesPayee =
        Boolean(secret) ||
        (Boolean(merchantCode) && merchantCode !== (config.merchantCode ?? ""));

      if (changesPayee) {
        setPending(body);
        return;
      }

      send(body);
    },
    [config.accountKind, config.merchantCode, config.provider, send],
  );

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card p-4 transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <WalletMark name={config.provider} size={44} />
          <h3 className="font-heading text-[15px] font-bold text-foreground">{copy.name}</h3>
        </div>
        {config.payable ? (
          <Chip glyph="flash" tone="brand">Live</Chip>
        ) : config.enabled ? (
          <Chip tone="warn">Not shown to residents</Chip>
        ) : (
          <Chip>{set ? "Off" : "Not set"}</Chip>
        )}
      </div>
      <ShareBar label="ready" total={steps.length} value={ready} />
      <HealthBanner health={config.health} />
      <div className="flex flex-wrap gap-1.5">
        <Chip glyph="key" tone={config.secret.configured ? "brand" : "neutral"}>
          {config.secret.configured ? `Key ${config.secret.fingerprint ?? "installed"}` : "No key"}
        </Chip>
        <Chip glyph={config.mode === "LIVE" ? "cash" : "flask"}>{config.mode === "LIVE" ? "Real money" : "Test mode"}</Chip>
        {config.merchantCode ? <Chip glyph="pricetag">{config.merchantCode}</Chip> : null}
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        <Button onClick={() => setOpen(true)} size="sm" type="button" variant="outline">
          <Pencil aria-hidden="true" className="size-3.5" />
          {set ? "Edit" : "Set up"}
        </Button>
        {set ? (
          <Button
            className="text-muted-foreground hover:text-destructive"
            disabled={saving}
            onClick={() => onDelete(config.provider)}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
            Remove
          </Button>
        ) : null}
      </div>

      <Dialog onOpenChange={close} open={open}>
        <DialogContent className={pending ? "sm:max-w-md" : "sm:max-w-2xl"}>
          <DialogHeader>
            <DialogTitle>{pending ? "Enter your PIN" : copy.name}</DialogTitle>
            <DialogDescription>
              {pending ? "Changing where payments go needs your app lock PIN." : copy.where}
            </DialogDescription>
          </DialogHeader>
      {pending ? (
        <div className="space-y-3 py-2">
          <PinBoxes
            disabled={saving}
            label="PIN"
            onChange={setPin}
            onComplete={(entered) => send({ ...pending, pin: entered })}
            value={pin}
          />
          <div className="flex justify-end">
            <Button disabled={saving} onClick={() => setPending(null)} type="button" variant="outline">
              Back
            </Button>
          </div>
        </div>
      ) : (
      <form className="space-y-3" onSubmit={submit}>
        {copy.merchantLabel ? (
          <Input
            defaultValue={config.merchantCode ?? ""}
            label={copy.merchantLabel}
            name="merchantCode"
            placeholder={config.provider === "ESEWA" ? "EPAYTEST" : ""}
          />
        ) : null}

        <Input
          hint="Blank keeps the stored key. It can be replaced, never read back."
          label={copy.secretLabel}
          name="secret"
          placeholder="••••••••••••"
          type="password"
        />
        <SecretState secret={config.secret} />

        <div className="flex flex-wrap items-center gap-4 text-[13.5px]">
          <label className="flex items-center gap-2">
            <input
              defaultChecked={config.mode === "LIVE"}
              name="mode"
              type="checkbox"
              value="LIVE"
            />
            Live mode (real money)
          </label>
          <label className="flex items-center gap-2">
            <input defaultChecked={config.enabled} name="enabled" type="checkbox" />
            Offer this to residents
          </label>
        </div>

        {config.blockedReason ? (
          <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-[12px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {config.blockedReason}
          </p>
        ) : null}

        <div className="flex justify-end">
          <button
            className="h-10 rounded-xl bg-brand-teal px-4 text-[13.5px] font-semibold text-white transition hover:bg-brand-teal/90 disabled:opacity-60"
            disabled={saving}
            type="submit"
          >
            Save {copy.name}
          </button>
        </div>
      </form>
      )}
        </DialogContent>
      </Dialog>
    </article>
  );
}

export const HostelAdminPaymentGatewaysPageContent = memo(
  function HostelAdminPaymentGatewaysPageContent() {
    const [message, setMessage] = useState("");
    const [saving, setSaving] = useState(false);

    const resource = usePortalResource<{ gateways: GatewayConfig[] }>(
      hostelAdminEndpoints.paymentGateways,
      { errorMessage: "Could not load payment gateways." },
    );
    const gateways = (resource.data?.gateways ?? []).filter((config) =>
      SHOWN_GATEWAYS.includes(config.provider),
    );
    const fonepay = gateways.find((config) => config.provider === "FONEPAY");
    const others = gateways.filter(
      (config): config is GatewayConfig & { provider: CardProvider } => config.provider !== "FONEPAY",
    );

    const save = useCallback(
      async (body: Record<string, unknown>) => {
        setSaving(true);
        setMessage("");

        try {
          await browserApi(hostelAdminEndpoints.paymentGateways, {
            body: JSON.stringify(body),
            method: "PUT",
          });
          setMessage("Saved.");
          await resource.refreshAsync();
          return true;
        } catch (error) {
          setMessage(
            error instanceof Error ? error.message : "Could not save this gateway.",
          );
          return false;
        } finally {
          setSaving(false);
        }
      },
      [resource],
    );

    const remove = useCallback(
      async (provider: GatewayConfig["provider"]) => {
        setSaving(true);
        setMessage("");

        try {
          await browserApi(
            `${hostelAdminEndpoints.paymentGateways}?provider=${provider}`,
            { method: "DELETE" },
          );
          setMessage("Removed, along with its stored key.");
          await resource.refreshAsync();
        } catch (error) {
          setMessage(
            error instanceof Error ? error.message : "Could not remove this gateway.",
          );
        } finally {
          setSaving(false);
        }
      },
      [resource],
    );

    return (
      <div className="mx-auto max-w-[1448px] space-y-5">
        <PageHeader
          description="Residents pay rent online, straight into your bank account."
          icon={Zap}
          title={PAYMENT_WAYS.online.name}
        />

        <Message value={message} />

        {resource.state === "loading" ? <LoadingRows /> : null}
        {resource.state === "error" ? (
          <EmptyState label="Payment gateways could not be loaded." />
        ) : null}

        {fonepay ? (
          <>
            <HealthBanner health={fonepay.health} />
            <FonepaySetup config={fonepay} refresh={resource.refreshAsync} />
          </>
        ) : null}

        {others.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {others.map((config) => (
              <GatewayCard
                config={config}
                key={config.provider}
                onDelete={remove}
                onSave={save}
                saving={saving}
              />
            ))}
          </div>
        ) : null}
      </div>
    );
  },
);
