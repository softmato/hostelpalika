"use client";

import { ArrowUpRight, Building2, KeyRound, LayoutDashboard, LogOut, UserRound, Wallet } from "@/components/icons";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { CopyButton } from "@/app/_components/payment-method-ui";
import { currency } from "@/app/_components/shared-ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiRequestError, browserApi } from "@/lib/browser-api";
import { signOutRequest } from "@/lib/sign-out";
import { uploadFile } from "@/lib/uploads/uploader";
import { cn } from "@/lib/utils";
import { formatHostelDate } from "@hostel/shared/calendar/bs";

type Payout = { accountName: string; accountNumber: string; bankName: string; method: "BANK" | "ESEWA" | "KHALTI" };

/** `GET /api/v1/creator` (`getCreatorDashboard`). */
export type CreatorBoard = {
  account: { email: string; image: string | null; name: string; username: string };
  code: {
    code: string;
    commissionType: "AMOUNT" | "PERCENT";
    commissionValue: number;
    discountPercent: number;
    link: string;
    offerText: string;
    status: "ACTIVE" | "INACTIVE" | "PENDING";
  } | null;
  payout: Payout | null;
  referrals: {
    boughtAt: string | null;
    commission: { amount: number; status: "EARNED" | "NONE" | "PAID" };
    hostelName: string;
    id: string;
    joinedAt: string;
    status: "LIVE" | "PENDING";
  }[];
  stats: {
    available: number;
    earned: number;
    live: number;
    paid: number;
    purchased: number;
    registered: number;
    requested: number;
  } | null;
  withdrawals: {
    amount: number;
    decidedAt: string | null;
    id: string;
    note: string;
    payout: Payout;
    requestedAt: string;
    status: "PAID" | "REJECTED" | "REQUESTED";
  }[];
};

/** The hero photo (right side of the header). Optional: missing, the green wash shows alone. */
const HERO = "/creators/hero.webp";

const METHODS: { key: Payout["method"]; label: string }[] = [
  { key: "ESEWA", label: "eSewa" },
  { key: "KHALTI", label: "Khalti" },
  { key: "BANK", label: "Bank" },
];

function errorText(error: unknown) {
  if (error instanceof ApiRequestError) {
    const issues = (error.details as { issues?: { message: string }[] } | undefined)?.issues;

    return issues?.[0]?.message ?? error.message;
  }

  return error instanceof Error ? error.message : "Something went wrong.";
}

/**
 * A creator's own page at `/c/username`: their coupon to share, how many
 * hostels used it, how many bought a plan, what that earned, and the button
 * that asks for the money. Layout after the "creator overview" references;
 * colour is ours (green on white).
 */
export function CreatorDashboard({ initial }: { initial: CreatorBoard }) {
  const router = useRouter();
  const [board, setBoard] = useState(initial);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<"password" | "profile" | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  const { account, code, stats } = board;

  async function act(path: string, method: string, body: unknown, done: string) {
    setBusy(true);
    setNotice("");

    try {
      const next = await browserApi<CreatorBoard>(path, {
        body: body === undefined ? undefined : JSON.stringify(body),
        method,
      });

      setBoard(next);
      setNotice(done);

      return next;
    } catch (error) {
      setNotice(errorText(error));

      return null;
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    if (!board.payout) {
      setNotice("Add where to send your money first.");
      document.getElementById("payout")?.scrollIntoView({ behavior: "smooth" });

      return;
    }

    await act("/api/v1/creator/withdrawals", "POST", undefined, "Request sent. We pay it to your saved account.");
  }

  async function signOut() {
    if (!(await confirm({ actionLabel: "Sign out", description: "You will need your username and password to come back.", title: "Sign out?" }))) {
      return;
    }

    await signOutRequest();
    router.push("/login");
    router.refresh();
  }

  const open = board.withdrawals.find((row) => row.status === "REQUESTED");
  const rate = stats && stats.registered > 0 ? Math.round((stats.purchased / stats.registered) * 100) : 0;

  return (
    <main className="min-h-dvh bg-muted/50 px-3 py-4 sm:px-6 sm:py-8">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[28px] border border-border bg-card shadow-sm">
        {/* Hero: a green wash, and the photo on the right fading into it. The photo is optional: a missing file leaves the wash. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-linear-to-b from-primary/15 via-primary/5 to-transparent" />
        <div
          aria-hidden
          className="pointer-events-none absolute right-0 top-0 h-[420px] w-full bg-cover bg-right-top bg-no-repeat opacity-40 [mask-image:linear-gradient(to_bottom,black_70%,transparent)] sm:opacity-100"
          style={{ backgroundImage: `url(${HERO})` }}
        />

        <div className="relative space-y-4 p-4 sm:p-6">
          <header className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" className="h-7 w-auto" src="/brand/hostelpalika-mark.png" />
              <span className="font-heading text-[15px] font-semibold text-foreground">Creators</span>
            </div>
            <nav aria-label="Sections" className="hidden items-center gap-1 rounded-full border border-border bg-card/80 p-1 backdrop-blur md:flex">
              <NavPill href="#overview" icon={<LayoutDashboard className="size-4" />} label="Overview" />
              <NavPill href="#hostels" icon={<Building2 className="size-4" />} label="Hostels" />
              <NavPill href="#payout" icon={<Wallet className="size-4" />} label="Payouts" />
            </nav>
            <div className="flex items-center gap-1.5">
              <RoundButton label="Edit profile" onClick={() => setDialog("profile")}>
                <UserRound className="size-4" />
              </RoundButton>
              <RoundButton label="Change password" onClick={() => setDialog("password")}>
                <KeyRound className="size-4" />
              </RoundButton>
              <RoundButton label="Sign out" onClick={() => void signOut()}>
                <LogOut className="size-4" />
              </RoundButton>
              <Avatar image={account.image} name={account.name} size="sm" />
            </div>
          </header>

          <div className="pb-6 pt-8 sm:pb-16 sm:pt-14" id="overview">
            <p className="text-sm text-muted-foreground">
              {account.name} · @{account.username}
            </p>
            <h1 className="mt-1 font-heading text-4xl font-semibold leading-[1.05] tracking-tight text-foreground sm:text-5xl">
              Creator
              <br />
              overview
            </h1>
          </div>

          {notice ? (
            <p aria-live="polite" className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm text-foreground">
              {notice}
            </p>
          ) : null}

          <div className="grid gap-3 lg:grid-cols-4">
            <Glass className="flex flex-col gap-4 lg:row-span-2">
              <div className="flex items-start justify-between gap-2">
                <p className="font-heading text-base font-semibold text-foreground">Your coupon</p>
                {code ? <StatusChip status={code.status} /> : null}
              </div>
              {code ? (
                <>
                  <div className="space-y-2">
                    <p className="rounded-xl border border-dashed border-border bg-card px-3 py-2.5 text-center font-mono text-xl tracking-[0.2em] text-foreground">
                      {code.code}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <CopyButton label="Copy code" value={code.code} />
                      <CopyButton label="Copy link" value={code.link} />
                    </div>
                    <p className="truncate text-[13px] text-muted-foreground">{code.link.replace(/^https?:\/\//, "")}</p>
                  </div>
                  {code.status === "PENDING" ? (
                    <Note>Not approved yet. Your code will work after we approve it.</Note>
                  ) : code.status === "INACTIVE" ? (
                    <Note>Paused. Hostels cannot use your code right now.</Note>
                  ) : null}
                  <p className="text-[13px] text-muted-foreground">
                    {code.offerText ? `Hostels get ${code.offerText} after the free trial.` : "Hostels get the normal free trial."}
                  </p>
                  {stats ? (
                    <div className="mt-auto space-y-3 border-t border-border pt-4">
                      <p className="text-[13px] font-medium text-foreground">Your hostels</p>
                      <Bar label="Signed up" max={stats.registered} value={stats.registered} />
                      <Bar label="Went live" max={stats.registered} value={stats.live} />
                      <Bar label="Bought a plan" max={stats.registered} value={stats.purchased} />
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No coupon is linked to this account yet.</p>
              )}
            </Glass>

            {stats ? (
              <>
                <StatTile label="Signed up" note={`${stats.live} live`} value={String(stats.registered)} />
                <StatTile label="Bought a plan" note={stats.registered > 0 ? `${rate}% of sign-ups` : "None yet"} value={String(stats.purchased)} />
                <StatTile label="Earned" note={`${currency(stats.paid)} paid out`} value={currency(stats.earned)} />

                <Glass className="lg:col-span-2">
                  <p className="font-heading text-base font-semibold text-foreground">Earnings</p>
                  <SemiGauge
                    parts={[
                      { label: "Paid out", tone: "brand", value: stats.paid },
                      { label: "Requested", tone: "warning", value: stats.requested },
                      { label: "Available", tone: "soft", value: stats.available },
                    ]}
                    total={currency(stats.earned)}
                  />
                </Glass>

                <div className="flex flex-col justify-between gap-4 rounded-3xl bg-primary p-5 text-primary-foreground">
                  <div>
                    <p className="text-[13px] text-primary-foreground/80">Available to withdraw</p>
                    <p className="mt-1 font-heading text-3xl font-semibold">{currency(stats.available)}</p>
                    {stats.requested > 0 ? (
                      <p className="mt-1 text-[12.5px] text-primary-foreground/80">{currency(stats.requested)} requested</p>
                    ) : null}
                  </div>
                  <Button
                    className="rounded-full bg-primary-foreground text-primary hover:bg-primary-foreground/90"
                    disabled={busy || stats.available <= 0 || Boolean(open)}
                    onClick={() => void withdraw()}
                    type="button"
                  >
                    {open ? "Request waiting" : "Withdraw"}
                    <ArrowUpRight className="size-4" />
                  </Button>
                </div>
              </>
            ) : null}
          </div>

          {stats ? (
            <>
              <Glass id="hostels">
                <p className="mb-3 font-heading text-base font-semibold text-foreground">Hostels that used your coupon</p>
                {board.referrals.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">No hostel has used your coupon yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] border-separate border-spacing-y-1.5 text-sm">
                      <thead>
                        <tr className="text-left text-[12.5px] text-muted-foreground">
                          <th className="px-3 font-normal">Hostel</th>
                          <th className="px-3 font-normal">Status</th>
                          <th className="px-3 text-right font-normal">Commission</th>
                        </tr>
                      </thead>
                      <tbody>
                        {board.referrals.map((row) => (
                          <tr className="bg-muted/50" key={row.id}>
                            <td className="rounded-l-xl px-3 py-2.5">
                              <p className="font-semibold text-foreground">{row.hostelName}</p>
                              <p className="text-[12px] text-muted-foreground">
                                Joined {formatHostelDate(row.joinedAt)}
                                {row.boughtAt ? ` · Bought ${formatHostelDate(row.boughtAt)}` : ""}
                              </p>
                            </td>
                            <td className="px-3 py-2.5">
                              <Dot tone={row.boughtAt ? "brand" : row.status === "LIVE" ? "soft" : "muted"}>
                                {row.boughtAt ? "Bought a plan" : row.status === "LIVE" ? "On free trial" : "Setting up"}
                              </Dot>
                            </td>
                            <td className="rounded-r-xl px-3 py-2.5 text-right">
                              {row.commission.status === "NONE" ? (
                                <span className="text-muted-foreground">—</span>
                              ) : (
                                <>
                                  <p className="font-semibold text-foreground">{currency(row.commission.amount)}</p>
                                  <p className="text-[12px] text-muted-foreground">{row.commission.status === "PAID" ? "Paid" : "Earned"}</p>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Glass>

              <div className="grid gap-3 md:grid-cols-2">
                <PayoutForm
                  busy={busy}
                  onSave={(payout) => act("/api/v1/creator/payout", "PUT", payout, "Payout details saved.")}
                  saved={board.payout}
                />
                <Section title="Withdrawals">
                  {board.withdrawals.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">No requests yet.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {board.withdrawals.map((row) => (
                        <li className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2.5" key={row.id}>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-foreground">{currency(row.amount)}</p>
                            <p className="truncate text-[12px] text-muted-foreground">
                              {formatHostelDate(row.requestedAt)} · {METHODS.find((m) => m.key === row.payout.method)?.label}{" "}
                              {row.payout.accountNumber}
                              {row.note ? ` · ${row.note}` : ""}
                            </p>
                          </div>
                          <Dot tone={row.status === "PAID" ? "brand" : row.status === "REQUESTED" ? "warning" : "muted"}>
                            {row.status === "PAID" ? "Paid" : row.status === "REQUESTED" ? "Waiting" : "Not paid"}
                          </Dot>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <ProfileDialog
        account={account}
        busy={busy}
        onClose={() => setDialog(null)}
        onSave={async (input) => {
          const next = await act("/api/v1/creator/profile", "PUT", input, "Profile saved.");

          if (next) {
            setDialog(null);
            // A new username is a new address.
            if (next.account.username !== account.username) {
              router.replace(`/c/${encodeURIComponent(next.account.username)}`);
            }
          }
        }}
        open={dialog === "profile"}
      />
      {confirmDialog}
      <PasswordDialog onClose={() => setDialog(null)} onDone={setNotice} open={dialog === "password"} />
    </main>
  );
}

function NavPill({ href, icon, label }: { href: string; icon: ReactNode; label: string }) {
  return (
    <a
      className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium text-muted-foreground transition first:bg-foreground first:text-background hover:text-foreground first:hover:text-background"
      href={href}
    >
      {icon}
      {label}
    </a>
  );
}

function RoundButton({ children, label, onClick }: { children: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      aria-label={label}
      className="flex size-9 items-center justify-center rounded-full border border-border bg-card/80 text-foreground backdrop-blur transition hover:bg-muted"
      onClick={onClick}
      title={label}
      type="button"
    >
      {children}
    </button>
  );
}

function Avatar({ image, name, size }: { image?: string | null; name: string; size: "lg" | "sm" }) {
  const box = size === "lg" ? "size-16 text-xl" : "size-9 text-sm";

  return image ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={name} className={cn(box, "shrink-0 rounded-full object-cover")} src={image} />
  ) : (
    <span className={cn(box, "flex shrink-0 items-center justify-center rounded-full bg-primary font-heading font-semibold text-primary-foreground")}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function StatusChip({ status }: { status: "ACTIVE" | "INACTIVE" | "PENDING" }) {
  return (
    <Dot tone={status === "ACTIVE" ? "brand" : status === "PENDING" ? "warning" : "muted"}>
      {status === "ACTIVE" ? "Live" : status === "PENDING" ? "Not approved yet" : "Paused"}
    </Dot>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-warning/10 px-3 py-2 text-[13px] text-foreground">{children}</p>;
}

/** The frosted card every block sits in, so the hero shows through at the top. */
function Glass({ children, className, id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={cn("rounded-3xl border border-border bg-card/80 p-5 backdrop-blur-md", className)} id={id}>
      {children}
    </section>
  );
}

function StatTile({ label, note, value }: { label: string; note: string; value: string }) {
  return (
    <Glass className="flex flex-col justify-between gap-6">
      <p className="text-[13px] font-medium text-foreground">{label}</p>
      <div>
        <p className="font-heading text-3xl font-semibold tracking-tight text-foreground">{value}</p>
        <p className="text-[12.5px] text-muted-foreground">{note}</p>
      </div>
    </Glass>
  );
}

function Section({ children, id, title }: { children: ReactNode; id?: string; title: string }) {
  return (
    <Glass id={id}>
      <h2 className="mb-3 font-heading text-base font-semibold text-foreground">{title}</h2>
      {children}
    </Glass>
  );
}

/** One step of the coupon's funnel: a labelled track filled by share of sign-ups. */
function Bar({ label, max, value }: { label: string; max: number; value: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;

  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[12.5px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium text-foreground">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

type Tone = "brand" | "muted" | "soft" | "warning";

const TONE_STROKE: Record<Tone, string> = {
  brand: "stroke-primary",
  muted: "stroke-muted",
  soft: "stroke-primary/40",
  warning: "stroke-warning",
};

const TONE_DOT: Record<Tone, string> = {
  brand: "bg-primary",
  muted: "bg-muted-foreground/40",
  soft: "bg-primary/40",
  warning: "bg-warning",
};

/** A half ring split by share, the total under its arc, the legend below. */
function SemiGauge({ parts, total }: { parts: { label: string; tone: Tone; value: number }[]; total: string }) {
  const sum = parts.reduce((all, part) => all + Math.max(part.value, 0), 0);
  const arc = "M 20 100 A 80 80 0 0 1 180 100";
  let start = 0;

  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-end sm:gap-8">
      <div className="relative w-full max-w-[260px]">
        <svg aria-hidden className="w-full" viewBox="0 0 200 110">
          <path className="stroke-muted" d={arc} fill="none" strokeLinecap="round" strokeWidth="14" />
          {sum > 0
            ? parts.map((part) => {
                const share = (Math.max(part.value, 0) / sum) * 100;
                const path = (
                  <path
                    className={TONE_STROKE[part.tone]}
                    d={arc}
                    fill="none"
                    key={part.label}
                    pathLength={100}
                    strokeDasharray={`${share} 100`}
                    strokeDashoffset={-start}
                    strokeWidth="14"
                  />
                );

                start += share;

                return path;
              })
            : null}
        </svg>
        <div className="absolute inset-x-0 bottom-0 text-center">
          <p className="font-heading text-2xl font-semibold text-foreground">{total}</p>
          <p className="text-[12px] text-muted-foreground">Total earned</p>
        </div>
      </div>
      <ul className="grid w-full flex-1 grid-cols-3 gap-3 sm:grid-cols-1">
        {parts.map((part) => (
          <li className="space-y-0.5 border-l-2 border-border pl-3 sm:flex sm:items-center sm:justify-between sm:space-y-0" key={part.label}>
            <span className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <span className={cn("size-2 rounded-full", TONE_DOT[part.tone])} />
              {part.label}
            </span>
            <span className="text-sm font-semibold text-foreground">{currency(part.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A status with a coloured dot, as the table rows in the reference show it. */
function Dot({ children, tone }: { children: ReactNode; tone: Tone }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium text-foreground">
      <span className={cn("size-2 rounded-full", TONE_DOT[tone])} />
      {children}
    </span>
  );
}

function PayoutForm({
  busy,
  onSave,
  saved,
}: {
  busy: boolean;
  onSave: (payout: Omit<Payout, "bankName"> & { bankName?: string }) => Promise<unknown>;
  saved: Payout | null;
}) {
  const [method, setMethod] = useState<Payout["method"]>(saved?.method ?? "ESEWA");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();

    void onSave({
      accountName: value("accountName"),
      accountNumber: value("accountNumber"),
      bankName: method === "BANK" ? value("bankName") : undefined,
      method,
    });
  }

  return (
    <Section id="payout" title="Where to send your money">
      <form className="grid gap-3" onSubmit={submit}>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="radiogroup">
          {METHODS.map((item) => (
            <button
              aria-checked={method === item.key}
              className={cn(
                "rounded-lg py-1.5 text-sm font-medium transition",
                method === item.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
              )}
              key={item.key}
              onClick={() => setMethod(item.key)}
              role="radio"
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        <Field label="Account holder's name">
          <Input defaultValue={saved?.accountName} name="accountName" required />
        </Field>
        <Field label={method === "BANK" ? "Account number" : `${method === "ESEWA" ? "eSewa" : "Khalti"} ID (phone number)`}>
          <Input defaultValue={saved?.accountNumber} inputMode={method === "BANK" ? "text" : "tel"} name="accountNumber" required />
        </Field>
        {method === "BANK" ? (
          <Field label="Bank">
            <Input defaultValue={saved?.bankName} name="bankName" required />
          </Field>
        ) : null}
        <div>
          <Button disabled={busy} type="submit">
            {saved ? "Save changes" : "Save"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function ProfileDialog({
  account,
  busy,
  onClose,
  onSave,
  open,
}: {
  account: CreatorBoard["account"];
  busy: boolean;
  onClose: () => void;
  onSave: (input: { name?: string; photoUrl?: string | null; username?: string }) => Promise<void>;
  open: boolean;
}) {
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = photo === undefined ? account.image : photo;

  async function pick(file: File | undefined) {
    if (!file) return;
    setUploading(true);

    try {
      const uploaded = await uploadFile(file, { kind: "image", label: "Profile photo", target: "public", visibility: "public" });

      if (uploaded?.url) setPhoto(uploaded.url);
    } finally {
      setUploading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const username = String(form.get("username") ?? "").trim().toLowerCase();

    void onSave({
      ...(name && name !== account.name ? { name } : {}),
      ...(username && username !== account.username ? { username } : {}),
      ...(photo !== undefined ? { photoUrl: photo } : {}),
    });
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          setPhoto(undefined);
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Hostels see your photo and name when they use your coupon.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="flex items-center gap-4">
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt={account.name} className="size-16 rounded-full object-cover" src={shown} />
            ) : (
              <span className="flex size-16 items-center justify-center rounded-full bg-muted font-heading text-xl font-semibold">
                {account.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={uploading} onClick={() => fileRef.current?.click()} size="sm" type="button" variant="outline">
                {uploading ? "Uploading…" : shown ? "Change photo" : "Add photo"}
              </Button>
              {shown ? (
                <Button onClick={() => setPhoto(null)} size="sm" type="button" variant="ghost">
                  Remove
                </Button>
              ) : null}
            </div>
            <input
              accept="image/*"
              className="hidden"
              onChange={(event) => void pick(event.target.files?.[0])}
              ref={fileRef}
              type="file"
            />
          </div>
          <Field label="Full name">
            <Input defaultValue={account.name} name="name" required />
          </Field>
          <Field hint="Your link and your login move with it." label="Username">
            <Input autoCapitalize="none" defaultValue={account.username} name="username" required />
          </Field>
          <DialogFooter>
            <Button disabled={busy || uploading} type="submit">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ onClose, onDone, open }: { onClose: () => void; onDone: (text: string) => void; open: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    setBusy(true);
    setError("");

    try {
      await browserApi("/api/v1/auth/change-password", {
        body: JSON.stringify({
          currentPassword: String(form.get("currentPassword") ?? ""),
          newPassword: String(form.get("newPassword") ?? ""),
        }),
        method: "POST",
      });
      onDone("Password changed.");
      onClose();
    } catch (submitError) {
      setError(errorText(submitError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={(next) => (next ? null : onClose())} open={open}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>At least 8 characters.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <Field label="Current password">
            <Input autoComplete="current-password" name="currentPassword" required type="password" />
          </Field>
          <Field error={error} label="New password">
            <Input autoComplete="new-password" minLength={8} name="newPassword" required type="password" />
          </Field>
          <DialogFooter>
            <Button disabled={busy} type="submit">
              Change password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
