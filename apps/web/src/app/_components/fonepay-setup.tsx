"use client";

import { PAYMENT_WAYS } from "@hostel/shared/constants/payment-ways";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";

import {
  FONEPAY_DYNAMIC_QR_NEEDS,
  FONEPAY_LINK_WARNING,
  FONEPAY_MERCHANT_DOCUMENTS,
  FONEPAY_PROTECTIONS,
  FONEPAY_SECRET_MAX,
  FONEPAY_TYPES,
  fonepayBenefits,
  fonepayKeyFile,
  fonepayProgress,
  fonepayRemoveWarning,
  fonepayReplaceWarning,
  fonepayShareWarning,
  type FonepaySource,
  fonepaySourceLine,
  type FonepayType,
  fonepayType,
  keyPasteProblem,
  publicKeyPem,
  secretKeyProblem,
} from "@hostel/shared/utils/fonepay-setup";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { Chip, RowMark, ShareBar } from "@/app/_components/hostel-admin-page-ui";
import type { GatewayConfig } from "@/app/_components/hostel-admin-payment-gateways-page";
import { Glyph } from "@/components/glyph";
import { PinBoxes } from "@/components/pin-boxes";
import { SupportDialog } from "@/components/support-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip } from "@/components/ui/tooltip";
import { WalletMark } from "@/components/wallet-mark";
import { browserApi, workspaceSlug } from "@/lib/browser-api";
import { saveBlob } from "@/lib/downloads/downloader";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

/**
 * Fonepay for one hostel, in the order its bank works (see
 * `@hostel/shared/utils/fonepay-setup`): a business QR, the application with our
 * public key, the login the bank sends back, then a check and the switch.
 *
 * - **Any change to the key or the login switches online payment off.** It comes
 *   back on only through "Check and switch on", which logs in to Fonepay first.
 *   So residents never meet a gateway nobody has tested.
 * - **There is no test mode here.** Fonepay publishes no shared test merchant, so
 *   a hostel only ever has live details; every save says LIVE.
 * - Nothing stored is ever shown, only replaced. The public key is the one
 *   exception, because it is made to be handed over.
 * - **A bank gives one of two products** (`FonepayType`). Dynamic QR's secret key
 *   comes behind a link that opens once, so its form saves the key on its own if
 *   the login has not come yet, and never opens for somebody who has no PIN.
 */

type Edit = "bank" | "make" | "paste" | "secret";

const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

export function FonepaySetup({ config, refresh }: { config: GatewayConfig; refresh: () => Promise<unknown> }) {
  const stored = fonepayType(config);
  /** What the owner is looking at; the stored key decides once it is taking payments. */
  const [choice, setChoice] = useState<FonepayType | null>(null);
  const type = (config.payable ? stored : (choice ?? stored)) ?? "CHECKOUT";
  const dynamic = type === "DYNAMIC_QR";
  const { key, live, login, ready } = fonepayProgress(config, type);
  const { confirm, confirmDialog } = useConfirm();
  const setupHref = usePathname().replace("payment-gateways", "payment-setup");
  /** Nothing stores this answer: having a key or a login is what proves it later. */
  const [answer, setAnswer] = useState<boolean | null>(null);
  const hasQr = answer ?? (stored || login ? true : null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [help, setHelp] = useState(false);
  const [picked, setPicked] = useState<FonepaySource | null>(null);
  const from = config.sharing?.from ?? null;
  const usedBy = config.sharing?.usedBy ?? [];
  // A branch others follow cannot follow one itself; the server refuses it too.
  const sources = usedBy.length > 0 ? [] : (config.sharing?.sources ?? []);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const put = (body: Record<string, unknown>) =>
    browserApi(hostelAdminEndpoints.paymentGateways, {
      body: JSON.stringify({ accountKind: "MERCHANT", mode: "LIVE", provider: "FONEPAY", ...body }),
      method: "PUT",
    });

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setProblem("");

    try {
      await work();
      toast.success(done);
    } catch (error) {
      setProblem(messageOf(error, "Could not reach Fonepay. Try again."));
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const check = () =>
    browserApi(`${hostelAdminEndpoints.paymentGateways}/test`, {
      body: JSON.stringify({ provider: "FONEPAY" }),
      method: "POST",
    });

  const switchOn = () =>
    run(async () => {
      // A row saved before test mode was dropped: the check reads the live login only.
      if (config.mode !== "LIVE") await put({ enabled: false });
      await check();
      await put({ enabled: true });
    }, "Online payment is on.");

  const replaceKey = async (next: Edit) => {
    const warning = fonepayReplaceWarning(stored, next === "secret" ? "DYNAMIC_QR" : "CHECKOUT");

    if (
      warning &&
      !(await confirm({
        actionLabel: "Replace key",
        description: warning,
        title: stored === "DYNAMIC_QR" ? "Delete the secret key?" : "Replace the key your bank has?",
        tone: "destructive",
      }))
    ) {
      return;
    }
    setEdit(next);
  };

  /** Everything that could stop the save is found before the owner opens the bank's link. */
  const enterSecret = async () => {
    const user = await browserApi<{ user: { hasLockPin?: boolean; viaTemporaryCredential?: boolean } }>("/api/v1/auth/me").then(
      (me) => me.user,
      () => null,
    );

    if (user?.viaTemporaryCredential) {
      toast.error("Temporary access cannot change where payments go.");
    } else if (user && !user.hasLockPin) {
      toast.error("Set your app lock PIN first, in Settings → Security.");
    } else if (stored === "CHECKOUT") {
      await replaceKey("secret");
    } else {
      setEdit("secret");
    }
  };

  const remove = async () => {
    if (
      await confirm({
        actionLabel: "Remove Fonepay",
        description:
          fonepayRemoveWarning(stored) +
          (usedBy.length > 0 ? ` Online payment also stops in ${usedBy.join(", ")}.` : ""),
        title: "Remove Fonepay?",
        tone: "destructive",
      })
    ) {
      await run(
        () => browserApi(`${hostelAdminEndpoints.paymentGateways}?provider=FONEPAY`, { method: "DELETE" }),
        "Fonepay removed.",
      );
      setAnswer(null);
      setChoice(null);
    }
  };

  const stopSharing = async () => {
    if (
      await confirm({
        actionLabel: "Stop sharing",
        description: `Online payment stops in this branch until it has its own Fonepay. ${from?.name} is not affected.`,
        title: `Stop using ${from?.name}'s Fonepay?`,
        tone: "destructive",
      })
    ) {
      await run(
        () => browserApi(`${hostelAdminEndpoints.paymentGateways}?provider=FONEPAY`, { method: "DELETE" }),
        "This branch no longer shares Fonepay.",
      );
      setAnswer(null);
    }
  };

  const branches =
    sources.length > 0 ? (
      <BranchFonepays
        busy={busy}
        current={from?.id}
        onPick={setPicked}
        sources={sources}
        title={from || stored ? "Use another branch's Fonepay" : "Same bank account as another branch?"}
      />
    ) : null;

  // Step 2 is done when the bank has answered, not when the key is made: a key
  // sitting here has not been sent to anyone.
  const done = [hasQr === true, ready, dynamic ? ready : login, live];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      {confirmDialog}

      <section className="rounded-2xl border border-border/70 bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <WalletMark name="FONEPAY" size={44} />
            <div>
              <h3 className="font-heading text-[17px] font-bold text-foreground">Fonepay</h3>
              {stored ? (
                <p className="text-[13px] text-muted-foreground">{FONEPAY_TYPES.find((one) => one.type === stored)?.name}</p>
              ) : null}
            </div>
          </div>
          {live ? (
            <Chip glyph="checkmark-circle" tone="brand">Taking payments</Chip>
          ) : (
            <Chip tone={key ? "warn" : "neutral"}>
              {from ? "Off" : ready ? "Ready to switch on" : key ? "Waiting for your bank" : "Not set up yet"}
            </Chip>
          )}
        </div>

        {usedBy.length > 0 ? (
          <p className="mt-4 flex items-start gap-2.5 rounded-xl bg-role-team-soft px-4 py-3 text-[13.5px] font-medium text-role-team">
            <Glyph className="mt-0.5 size-4 shrink-0" name="business" />
            {usedBy.join(", ")} {usedBy.length === 1 ? "uses" : "use"} this Fonepay too. Any change here changes it there.
          </p>
        ) : null}

        {from ? (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 p-4">
              <BranchFace coverUrl={from.coverUrl} />
              <div className="min-w-[180px] flex-1 text-[13.5px] text-muted-foreground">
                <p className="text-[15px] font-semibold text-foreground">This branch uses {from.name}&apos;s Fonepay</p>
                <p>
                  {live
                    ? "Online rent goes to that bank account. To change the key or login, open that branch."
                    : `Online payment is off in ${from.name}, so it is off here too.`}
                </p>
              </div>
              {config.merchantCode ? <Chip glyph="pricetag">{idName(stored)} {config.merchantCode}</Chip> : null}
            </div>
            {problem ? (
              <p className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-[13.5px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" role="alert">
                <Glyph className="mt-0.5 size-4 shrink-0" name="warning" />
                {problem}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                className="h-10 rounded-lg px-4"
                disabled={busy}
                onClick={() => void run(check, "Fonepay accepted the login.")}
                type="button"
                variant="outline"
              >
                Check connection
              </Button>
              <Button className="h-10 rounded-lg px-4" disabled={busy} onClick={() => void stopSharing()} type="button" variant="outline">
                Stop sharing
              </Button>
            </div>
            {branches}
          </div>
        ) : (
          <>
            <div className="mt-4">
              <ShareBar label="steps done" total={done.length} value={done.filter(Boolean).length} />
            </div>
            {stored ? null : branches}

            {live ? null : <TypePicker onPick={setChoice} type={type} />}

            <ol className="mt-6">
              <Step current={hasQr !== true} done={done[0]} number={1} title="Business Fonepay QR from your bank">
                <p>Does this hostel already have one?</p>
                <div className="flex flex-wrap gap-2">
                  {([true, false] as const).map((value) => (
                    <Button
                      aria-pressed={hasQr === value}
                      className={cn("h-11 rounded-lg px-4", hasQr === value && "border-primary ring-1 ring-primary")}
                      key={String(value)}
                      onClick={() => setAnswer(value)}
                      type="button"
                      variant="outline"
                    >
                      {value ? "Yes, a business QR" : "No, or only a personal QR"}
                    </Button>
                  ))}
                </div>
                {hasQr === false ? (
                  <div className="space-y-3 rounded-xl bg-muted/60 p-4">
                    <p className="text-foreground">
                      Ask the bank where the hostel has its account to register it as a Fonepay merchant. Take:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {FONEPAY_MERCHANT_DOCUMENTS.map((name) => (
                        <Chip className="bg-card" glyph="document-text" key={name}>{name}</Chip>
                      ))}
                    </div>
                    <p>A personal QR receives only about NPR 5,000 a day, so it cannot take rent online.</p>
                    <p>
                      Until then, residents can pay your normal QR and send proof.{" "}
                      <Link className="font-semibold text-primary underline-offset-4 hover:underline" href={setupHref}>
                        Add it in {PAYMENT_WAYS.manual.name}
                      </Link>
                    </p>
                  </div>
                ) : null}
              </Step>

              {dynamic ? (
                <Step current={hasQr === true && !ready} done={done[1]} number={2} title="Get these from your bank">
                  <p>There is no key to send: the bank makes it.</p>
                  <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
                    {FONEPAY_DYNAMIC_QR_NEEDS.map((need) => (
                      <Item glyph={need.glyph} key={need.title} text={need.text} title={need.title} />
                    ))}
                  </ul>
                </Step>
              ) : (
              <Step current={hasQr === true && !ready} done={done[1]} number={2} title="Send these three to your bank">
                <p>Ask for “Checkout by Fonepay”. The bank needs all three together.</p>
                <ul className="divide-y divide-border/70 rounded-xl border border-border/70">
                  <Item glyph="document-text" title="Bank's application form" text="From the bank. Fill it and sign it." />
                  <Item glyph="qr-code" title="Photo of your business QR" text="The printed QR from step 1." />
                  <Item
                    glyph="key"
                    text={key ? "Safe to email. It cannot move money." : "We make it here in one tap."}
                    title="Public key file"
                  >
                    {config.publicKey ? (
                      <>
                        <Button
                          className="h-9 rounded-lg px-3"
                          onClick={() =>
                            saveBlob(
                              new Blob([publicKeyPem(config.publicKey ?? "")], { type: "application/x-pem-file" }),
                              fonepayKeyFile(workspaceSlug()),
                            )
                          }
                          type="button"
                        >
                          <Glyph className="size-4" name="download" />
                          Download
                        </Button>
                        <Button
                          className="h-9 rounded-lg px-3"
                          onClick={() =>
                            void navigator.clipboard
                              .writeText(config.publicKey ?? "")
                              .then(() => toast.success("Public key copied."))
                          }
                          type="button"
                          variant="outline"
                        >
                          Copy
                        </Button>
                      </>
                    ) : (
                      <Button className="h-9 rounded-lg px-3" onClick={() => void replaceKey("make")} type="button">
                        {key ? "Make a new key" : "Make my key"}
                      </Button>
                    )}
                  </Item>
                </ul>
                <div className="flex flex-wrap gap-x-5 gap-y-1">
                  {key ? (
                    <TextButton onClick={() => void replaceKey("make")}>Bank asked for a new key</TextButton>
                  ) : null}
                  <TextButton onClick={() => void replaceKey("paste")}>
                    {key ? "Use a different key" : "My bank already has a key from me"}
                  </TextButton>
                </div>
              </Step>
              )}

              {dynamic ? (
                <Step current={hasQr === true && !ready} done={done[2]} number={3} title="Enter them here">
                  <p>{FONEPAY_LINK_WARNING}</p>
                  {key ? (
                    <div className="flex flex-wrap gap-1.5">
                      {config.merchantCode ? <Chip glyph="pricetag">{idName(type)} {config.merchantCode}</Chip> : null}
                      <Chip glyph="key" tone="brand">Secret key saved</Chip>
                      <Chip glyph="lock-closed" tone={login ? "brand" : "warn"}>{login ? "Login saved" : "Login missing"}</Chip>
                    </div>
                  ) : null}
                  <Button
                    className="h-10 rounded-lg px-4"
                    onClick={() => void enterSecret()}
                    type="button"
                    variant={ready ? "outline" : "default"}
                  >
                    {key ? "Change bank details" : "Enter bank details"}
                  </Button>
                </Step>
              ) : (
              <Step current={key && !login} done={done[2]} number={3} title="Enter what the bank sends back">
                <p>When the bank approves, it sends a terminal ID, a username and a password.</p>
                {stored !== "DYNAMIC_QR" && (config.merchantCode || login) ? (
                  <div className="flex flex-wrap gap-1.5">
                    {config.merchantCode ? <Chip glyph="pricetag">{idName(type)} {config.merchantCode}</Chip> : null}
                    <Chip glyph="lock-closed" tone={login ? "brand" : "warn"}>{login ? "Login saved" : "Login missing"}</Chip>
                  </div>
                ) : null}
                <Button
                  className="h-10 rounded-lg px-4"
                  // The bank's login is for its own product: it would sit beside the other's key.
                  disabled={stored === "DYNAMIC_QR"}
                  onClick={() => setEdit("bank")}
                  type="button"
                  variant={key && !login ? "default" : "outline"}
                >
                  {login ? "Change bank details" : "Enter bank details"}
                </Button>
              </Step>
              )}

              <Step current={ready && !live} done={done[3]} last number={4} title="Check it and switch it on">
                <p>
                  {dynamic
                    ? "We ask Fonepay for a NPR 1 QR to test your details. Nobody pays it, so no money moves."
                    : "We log in to Fonepay with your details to test them. No money moves."}
                </p>
                {problem ? (
                  <p className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" role="alert">
                    <Glyph className="mt-0.5 size-4 shrink-0" name="warning" />
                    {problem}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {live ? (
                    <>
                      <Button
                        className="h-10 rounded-lg px-4"
                        disabled={busy}
                        onClick={() => void run(check, "Fonepay accepted the login.")}
                        type="button"
                        variant="outline"
                      >
                        Check again
                      </Button>
                      <Button
                        className="h-10 rounded-lg px-4"
                        disabled={busy}
                        onClick={() => void run(() => put({ enabled: false }), "Online payment is off.")}
                        type="button"
                        variant="outline"
                      >
                        Switch off
                      </Button>
                    </>
                  ) : (
                    <Button className="h-10 rounded-lg px-4" disabled={busy || !ready} onClick={() => void switchOn()} type="button">
                      {busy ? "Checking…" : "Check and switch on"}
                    </Button>
                  )}
                </div>
              </Step>
            </ol>

            {stored ? branches : null}

            {stored || config.merchantCode ? (
              <div className="mt-2 border-t border-border/70 pt-4">
                <Button className="text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => void remove()} type="button" variant="ghost">
                  <Glyph className="size-4" name="trash" />
                  Remove Fonepay
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <aside className="space-y-4">
        <Facts facts={fonepayBenefits(type)} title="When it is on" />
        <Facts facts={FONEPAY_PROTECTIONS} title="How your bank details are stored" />

        <section className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 text-[13px] leading-5 text-muted-foreground sm:p-5">
          <h4 className="text-[15px] font-semibold text-foreground">Need help?</h4>
          <p>You apply in the hostel&apos;s name. We guide you at every step. Never send anyone your password, not even us.</p>
          <Button className="h-10 w-full rounded-lg" onClick={() => setHelp(true)} type="button" variant="outline">
            <Glyph className="size-4" name="chatbubble-ellipses" />
            Contact us
          </Button>
        </section>
      </aside>

      <SupportDialog onOpenChange={setHelp} open={help} />
      {picked ? (
        <ShareDialog
          onClose={() => setPicked(null)}
          onSave={async (pin) => {
            await put({ pin, useFrom: picked.id });
            setProblem("");
            await refresh();
          }}
          source={picked}
          warning={fonepayShareWarning(picked, !from && (stored !== null || Boolean(config.merchantCode)))}
        />
      ) : null}
      {edit ? (
        <EditDialog
          config={config}
          edit={edit}
          onClose={() => setEdit(null)}
          // Off until the check passes again; see the note at the top.
          onSave={async (body) => {
            await put({ ...body, enabled: false });
            setProblem("");
            await refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/** What the bank calls the number: a terminal ID for Checkout, a merchant code for Dynamic QR. */
const idName = (type: FonepayType | null) => (type === "DYNAMIC_QR" ? "Merchant code" : "Terminal");

/** Which of Fonepay's two products the bank gave, with what each means on hover. Choosing here saves nothing. */
function TypePicker({ onPick, type }: { onPick: (type: FonepayType) => void; type: FonepayType }) {
  return (
    <section className="mt-6 space-y-2.5">
      <h4 className="text-[15px] font-semibold text-foreground">Which Fonepay did your bank give you?</h4>
      <div className="flex flex-wrap gap-2">
        {FONEPAY_TYPES.map((one) => (
          <Tooltip
            content={
              <>
                <p>{one.why}</p>
                <p className="mt-1.5 font-semibold">{one.sign}</p>
              </>
            }
            key={one.type}
          >
            <button
              aria-pressed={type === one.type}
              className={cn(
                "inline-flex h-11 items-center gap-2 rounded-lg border border-border/70 px-3.5 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                type === one.type && "border-primary ring-1 ring-primary",
              )}
              onClick={() => onPick(one.type)}
              type="button"
            >
              {one.name}
              {one.recommended ? <Chip tone="brand">Recommended</Chip> : null}
              <Glyph aria-hidden className="size-4 shrink-0 text-muted-foreground" name="information-circle" />
            </button>
          </Tooltip>
        ))}
      </div>
    </section>
  );
}

/** A branch by its first exterior photo, the way the branch switcher shows it. */
function BranchFace({ coverUrl }: { coverUrl?: string | null }) {
  if (!coverUrl) return <RowMark glyph="business" />;

  // eslint-disable-next-line @next/next/no-img-element -- a 44px thumbnail of a stored photo
  return <img alt="" className="size-11 shrink-0 rounded-lg object-cover" height={44} src={coverUrl} width={44} />;
}

/** The owner's other branches with Fonepay on, each one tap from being used here. */
function BranchFonepays({
  busy,
  current,
  onPick,
  sources,
  title,
}: {
  busy: boolean;
  current: string | undefined;
  onPick: (source: FonepaySource) => void;
  sources: FonepaySource[];
  title: string;
}) {
  return (
    <section className="mt-5 space-y-2">
      <h4 className="text-[15px] font-semibold text-foreground">{title}</h4>
      <ul className="divide-y divide-border/70 rounded-xl border border-border/70 text-[13.5px] text-muted-foreground">
        {sources.map((source) => (
          <Item key={source.id} mark={<BranchFace coverUrl={source.coverUrl} />} text={fonepaySourceLine(source)} title={source.name}>
            {source.id === current ? (
              <Chip glyph="checkmark" tone="brand">In use</Chip>
            ) : (
              <Button
                aria-label={`Use ${source.name}'s Fonepay`}
                className="h-9 rounded-lg px-3"
                disabled={busy}
                onClick={() => onPick(source)}
                type="button"
                variant="outline"
              >
                Use this
              </Button>
            )}
          </Item>
        ))}
      </ul>
    </section>
  );
}

/** Only the PIN is asked for: the key and login are copied on the server, never shown. */
function ShareDialog({
  onClose,
  onSave,
  source,
  warning,
}: {
  onClose: () => void;
  onSave: (pin: string) => Promise<void>;
  source: FonepaySource;
  warning: string;
}) {
  const [pin, setPin] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (entered: string) => {
    setSaving(true);
    setError("");

    try {
      await onSave(entered);
      toast.success(`This branch now uses ${source.name}'s Fonepay.`);
      onClose();
    } catch (failure) {
      setError(messageOf(failure, "Could not save. Try again."));
      setPin("");
      setSaving(false);
    }
  };

  return (
    <Dialog onOpenChange={(open) => (open || saving ? undefined : onClose())} open>
      <DialogContent className="sm:max-w-md sm:p-7">
        <DialogHeader className="flex-row items-start gap-4 pr-8 text-left">
          <WalletMark name="FONEPAY" size={44} />
          <div className="min-w-0 space-y-1">
            <DialogTitle>Use {source.name}&apos;s Fonepay</DialogTitle>
            <DialogDescription>{warning} Enter your PIN to continue.</DialogDescription>
          </div>
        </DialogHeader>
        {error ? (
          <p className="rounded-xl bg-rose-50 p-3 text-[13.5px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" role="alert">
            {error}
          </p>
        ) : null}
        <PinBoxes disabled={saving} label="PIN" onChange={setPin} onComplete={(entered) => void save(entered)} value={pin} />
        <Button className="h-11 justify-self-start rounded-lg px-4" disabled={saving} onClick={onClose} type="button" variant="outline">
          {saving ? "Checking with Fonepay…" : "Cancel"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Facts({ facts, title }: { facts: typeof FONEPAY_PROTECTIONS; title: string }) {
  return (
    <section className="space-y-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5">
      <h4 className="text-[15px] font-semibold text-foreground">{title}</h4>
      <ul className="space-y-3.5">
        {facts.map((fact) => (
          <li className="flex gap-3" key={fact.title}>
            <RowMark glyph={fact.glyph} />
            <div className="min-w-0 text-[13px] leading-5 text-muted-foreground">
              <p className="text-[13.5px] font-semibold text-foreground">{fact.title}</p>
              {fact.text}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Step({
  children,
  current,
  done,
  last = false,
  number,
  title,
}: {
  children: ReactNode;
  current: boolean;
  done: boolean;
  last?: boolean;
  number: number;
  title: string;
}) {
  return (
    <li aria-current={current ? "step" : undefined} className="flex gap-4">
      <div className="flex flex-col items-center">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold",
            done || current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
          )}
        >
          {done ? <Glyph className="size-4" name="checkmark" /> : number}
          <span className="sr-only">{done ? "Done" : current ? "Do this now" : "Later"}</span>
        </span>
        {last ? null : <span aria-hidden className={cn("w-px flex-1", done ? "bg-primary" : "bg-border")} />}
      </div>
      <div className={cn("min-w-0 flex-1 space-y-3 pt-1 text-[13.5px] text-muted-foreground", !last && "pb-8")}>
        <h4 className="text-[15px] font-semibold text-foreground">{title}</h4>
        {children}
      </div>
    </li>
  );
}

function Item({
  children,
  glyph = "business",
  mark = <RowMark glyph={glyph} />,
  text,
  title,
}: {
  children?: ReactNode;
  glyph?: Parameters<typeof RowMark>[0]["glyph"];
  /** Drawn instead of the glyph: a branch's own photo. */
  mark?: ReactNode;
  text: string;
  title: string;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      {mark}
      <div className="min-w-[160px] flex-1">
        <p className="font-semibold text-foreground">{title}</p>
        <p className="text-[13px]">{text}</p>
      </div>
      {children ? <div className="flex gap-2">{children}</div> : null}
    </li>
  );
}

function TextButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      className="min-h-11 text-[13px] font-semibold text-primary underline-offset-4 hover:underline sm:min-h-0"
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

const EDIT_COPY: Record<Edit, { submit: string; text: string; title: string }> = {
  bank: {
    submit: "Continue",
    text: "Copy these exactly from the bank's email or letter.",
    title: "Bank details",
  },
  make: {
    submit: "Make the key",
    text: "We make two matching keys. The public key is a file you send to your bank. The private key stays locked with us and signs each payment QR.",
    title: "Make your Fonepay key",
  },
  paste: {
    submit: "Continue",
    text: "Only if your bank already has a public key from you. Paste the private key that matches it.",
    title: "Use the key you already have",
  },
  secret: {
    submit: "Continue",
    text: FONEPAY_LINK_WARNING,
    title: "Dynamic QR details",
  },
};

/** One change, then the PIN. The form stays mounted behind the PIN so Back loses nothing. */
function EditDialog({
  config,
  edit,
  onClose,
  onSave,
}: {
  config: GatewayConfig;
  edit: Edit;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => Promise<void>;
}) {
  const copy = EDIT_COPY[edit];
  const loginSaved = Boolean(config.username?.configured && config.password?.configured);
  const stored = fonepayType(config);
  /** Details saved for Checkout by Fonepay are no use to Dynamic QR, so all are asked again. */
  const sameType = stored === null || stored === "DYNAMIC_QR";
  const secretSaved = stored === "DYNAMIC_QR";
  const secretLoginHint =
    loginSaved && sameType ? "Leave blank to keep the saved one." : loginSaved ? undefined : "Not sent yet? Leave it blank and add it later.";
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [pin, setPin] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();

    if (edit === "make") {
      setPending({ generateKey: true });
      return;
    }

    if (edit === "paste") {
      const problem = keyPasteProblem(value("secret"));
      if (problem) setError(problem);
      else setPending({ secret: value("secret") });
      return;
    }

    const secretKey = value("secretKey");
    const wrong = secretKey ? secretKeyProblem(secretKey) : null;

    if (wrong) {
      setError(wrong);
      return;
    }

    // A blank field keeps what is stored, so it is left out rather than sent empty.
    const username = value("username");
    const password = String(form.get("password") ?? "");
    setPending({
      merchantCode: value("merchantCode"),
      ...(username ? { username } : {}),
      ...(password ? { password } : {}),
      ...(secretKey ? { secretKey } : {}),
    });
  };

  const save = async (entered: string) => {
    setSaving(true);
    setError("");

    try {
      await onSave({ ...pending, pin: entered });
      toast.success(edit === "bank" || edit === "secret" ? "Bank details saved." : "Key saved. Download the public key for your bank.");
      onClose();
    } catch (failure) {
      setError(messageOf(failure, "Could not save. Try again."));
      setPin("");
      setSaving(false);
    }
  };

  return (
    <Dialog onOpenChange={(open) => (open || saving ? undefined : onClose())} open>
      <DialogContent className={cn("sm:p-7", pending ? "sm:max-w-md" : "sm:max-w-3xl")}>
        <DialogHeader className="flex-row items-start gap-4 pr-8 text-left">
          <WalletMark name="FONEPAY" size={44} />
          <div className="min-w-0 space-y-1">
            <DialogTitle>{pending ? "Enter your PIN" : copy.title}</DialogTitle>
            <DialogDescription>
              {pending ? "Your app lock PIN. It protects where your hostel's money goes." : copy.text}
            </DialogDescription>
          </div>
        </DialogHeader>

        {error ? (
          <p className="rounded-xl bg-rose-50 p-3 text-[13.5px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" role="alert">
            {error}
          </p>
        ) : null}

        {pending ? (
          <div className="space-y-4">
            <PinBoxes disabled={saving} label="PIN" onChange={setPin} onComplete={(entered) => void save(entered)} value={pin} />
            <Button className="h-11 rounded-lg px-4" disabled={saving} onClick={() => setPending(null)} type="button" variant="outline">
              Back
            </Button>
          </div>
        ) : null}

        <form className="space-y-5" hidden={Boolean(pending)} onSubmit={submit}>
          {edit === "bank" ? (
            <div className="grid gap-5 sm:grid-cols-2">
              <Field className="sm:col-span-2" label="Terminal ID">
                <Input autoComplete="off" defaultValue={config.merchantCode ?? ""} maxLength={64} name="merchantCode" required />
              </Field>
              <Field hint={loginSaved ? "Leave blank to keep the saved one." : undefined} label="Username">
                <Input autoComplete="off" maxLength={128} name="username" placeholder={loginSaved ? "Saved" : ""} required={!loginSaved} spellCheck={false} />
              </Field>
              <Field hint={loginSaved ? "Leave blank to keep the saved one." : undefined} label="Password">
                <Input autoComplete="new-password" maxLength={256} name="password" placeholder={loginSaved ? "Saved" : ""} required={!loginSaved} type="password" />
              </Field>
            </div>
          ) : null}

          {edit === "secret" ? (
            <div className="grid gap-5 sm:grid-cols-2">
              <Field className="sm:col-span-2" hint="Usually the merchant ID. If Fonepay refuses it, try the terminal ID." label="Merchant code">
                <Input autoComplete="off" defaultValue={sameType ? (config.merchantCode ?? "") : ""} maxLength={64} name="merchantCode" required spellCheck={false} />
              </Field>
              <Field className="sm:col-span-2" hint={secretSaved ? "Leave blank to keep the saved one." : "The key itself, not the link."} label="Secret key">
                <Input autoComplete="off" className="font-mono" maxLength={FONEPAY_SECRET_MAX} name="secretKey" placeholder={secretSaved ? "Saved" : ""} required={!secretSaved} spellCheck={false} />
              </Field>
              <Field hint={secretLoginHint} label="Username">
                <Input autoComplete="off" maxLength={128} name="username" placeholder={loginSaved && sameType ? "Saved" : ""} required={loginSaved && !sameType} spellCheck={false} />
              </Field>
              <Field hint={secretLoginHint} label="Password">
                <Input autoComplete="new-password" maxLength={256} name="password" placeholder={loginSaved && sameType ? "Saved" : ""} required={loginSaved && !sameType} type="password" />
              </Field>
            </div>
          ) : null}

          {edit === "paste" ? (
            <Field hint="With or without the BEGIN and END lines. Both work." label="Private key">
              <Textarea autoComplete="off" className="min-h-44 font-mono text-[13px]" maxLength={8192} name="secret" required spellCheck={false} />
            </Field>
          ) : null}

          <p className="flex items-center gap-2.5 rounded-xl bg-role-team-soft px-4 py-3 text-[13.5px] font-medium text-role-team">
            <Glyph className="size-4 shrink-0" name="lock-closed" />
            {edit === "make" ? "The private key is encrypted and never leaves our server." : "Encrypted before saving. No screen shows it again, not even to our team."}
          </p>

          <div className="flex justify-end gap-2">
            <Button className="h-11 rounded-lg px-4" onClick={onClose} type="button" variant="outline">
              Cancel
            </Button>
            <Button className="h-11 rounded-lg px-5" type="submit">
              {copy.submit}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
