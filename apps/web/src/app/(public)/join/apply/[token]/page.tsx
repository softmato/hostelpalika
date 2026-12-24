import type { Metadata } from "next";

import { AdmissionFormPage } from "@/app/_components/admission-form-page";
import { openAtTheirs } from "@/lib/client-brand-server";
import { NOINDEX } from "@/lib/seo";

export const metadata: Metadata = {
  // A hostel's private Form QR: never a search result.
  robots: NOINDEX,
  title: "Admission form",
};

export default async function ApplyPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ existing?: string }>;
}) {
  const [{ token }, { existing }] = await Promise.all([params, searchParams]);
  await openAtTheirs(`/join/apply/${token}`, `/join/apply/${token}${existing === "1" ? "?existing=1" : ""}`);

  // `?existing=1`: an old join-link QR, made for people already living here.
  return <AdmissionFormPage livesHereAtFirst={existing === "1"} token={token} />;
}
