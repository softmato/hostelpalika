import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CopyButton } from "@/app/_components/payment-method-ui";
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from "@/lib/auth-cookies";
import { NOINDEX } from "@/lib/seo";
import { serverApi, ServerApiError } from "@/lib/server-api";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

import { CreatorDashboard, type CreatorBoard } from "./creator-dashboard";

/**
 * `/c/username` (or `/c/CODE`). Two pages on one address:
 * - the creator, signed in, sees their own dashboard: who used the coupon,
 *   who bought a plan, what it earned, payouts;
 * - anyone else sees the coupon: who sent it, what the hostel gets and when,
 *   and one way on, to registration with the code filled. No site chrome.
 */
export const metadata: Metadata = { robots: NOINDEX, title: `Register your hostel on ${PLATFORM_NAME}` };

type Preview = {
  code: string;
  coverUrl: string | null;
  discountPercent: number;
  from: string;
  kind: "HOSTEL" | "PARTNER";
  rewardText: string;
};

type PageProps = { params: Promise<{ code: string }> };

/** The creator's own board when the visitor is the creator this address names. */
async function ownBoard(slug: string) {
  const jar = await cookies();

  if (!jar.has(ACCESS_TOKEN_COOKIE) && !jar.has(REFRESH_TOKEN_COOKIE)) {
    return null;
  }

  const board = await serverApi<CreatorBoard>("/api/v1/creator", { session: true }).catch(() => null);
  const own = slug.toLowerCase();

  return board && (board.account.username === own || board.code?.code.toLowerCase() === own) ? board : null;
}

export default async function CouponPage({ params }: PageProps) {
  const { code: slug } = await params;
  const board = await ownBoard(slug);

  if (board) {
    return <CreatorDashboard initial={board} />;
  }

  const preview = await serverApi<Preview>(`/api/v1/public/creators/${encodeURIComponent(slug)}`, {
    revalidate: 300,
  }).catch((error: unknown) => {
    // A dead, paused or not-yet-approved code is a 422: there is nothing to show.
    if (error instanceof ServerApiError && error.status < 500) {
      notFound();
    }

    throw error;
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
        <div className="relative rounded-b-[2rem] bg-primary px-6 pb-14 pt-6 text-center text-primary-foreground">
          <p className="font-heading text-base font-semibold">{PLATFORM_NAME}</p>
          <div className="absolute inset-x-0 -bottom-10 flex justify-center">
            {preview.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                alt={preview.from}
                className="size-20 rounded-full border-4 border-card bg-card object-cover"
                src={preview.coverUrl}
              />
            ) : (
              <span className="flex size-20 items-center justify-center rounded-full border-4 border-card bg-muted font-heading text-2xl font-semibold text-foreground">
                {preview.from.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>
        </div>
        <div className="space-y-5 px-6 pb-6 pt-14 text-center">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{preview.kind === "PARTNER" ? "Coupon from" : "Referred by"}</p>
            <p className="font-heading text-lg font-semibold text-foreground">{preview.from}</p>
          </div>
          <div className="space-y-1 rounded-2xl bg-muted/60 px-4 py-3">
            <p className="font-heading text-xl font-semibold text-foreground">{preview.rewardText || "Register your hostel"}</p>
            <p className="text-[13px] text-muted-foreground">
              {preview.kind === "PARTNER"
                ? "Free trial first. Applied when you buy your first plan."
                : "Added once your hostel goes live."}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3">
            <span className="font-mono text-lg tracking-widest text-foreground">{preview.code}</span>
            <CopyButton label="Copy" value={preview.code} />
          </div>
          <Link
            className="flex h-12 w-full items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground"
            href={`/register-hostel?ref=${encodeURIComponent(preview.code)}`}
          >
            Register your hostel
          </Link>
        </div>
      </div>
    </main>
  );
}
