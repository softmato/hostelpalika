import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CopyButton } from "@/app/_components/payment-method-ui";
import { NOINDEX } from "@/lib/seo";
import { serverApi, ServerApiError } from "@/lib/server-api";
import { PLATFORM_NAME } from "@hostel/shared/brand/brand";

/**
 * `/c/CODE` — a content creator's coupon link. A clean page, no site header or
 * footer: who sent it, what the hostel gets, and one way on, to registration
 * with the code already filled. The perks land on the first plan bought, after
 * the normal free trial (`settleCouponPurchase`).
 */
export const metadata: Metadata = { robots: NOINDEX, title: `Register your hostel on ${PLATFORM_NAME}` };

type Preview = { code: string; discountPercent: number; from: string; kind: "HOSTEL" | "PARTNER"; rewardText: string };

type PageProps = { params: Promise<{ code: string }> };

export default async function CouponPage({ params }: PageProps) {
  const { code } = await params;
  const preview = await serverApi<Preview>(`/api/v1/public/hostel-referral-codes/${encodeURIComponent(code)}`, {
    revalidate: 300,
  }).catch((error: unknown) => {
    // A dead or paused code is a 422: there is nothing to show.
    if (error instanceof ServerApiError && error.status < 500) {
      notFound();
    }

    throw error;
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm space-y-6 text-center">
        <p className="font-heading text-lg font-semibold text-brand-teal">{PLATFORM_NAME}</p>
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{preview.from}</p>
          <h1 className="font-heading text-2xl font-semibold text-foreground">
            {preview.rewardText || "Register your hostel"}
          </h1>
          <p className="text-sm text-muted-foreground">Free trial first.</p>
        </div>
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-3">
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
    </main>
  );
}
