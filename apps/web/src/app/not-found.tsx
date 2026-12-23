import type { Metadata } from "next";

import { NotFoundLinks } from "@/app/_components/not-found-links";
import { PublicFooter } from "@/components/public-footer";
import { PublicHeader } from "@/components/public-header";

export const metadata: Metadata = { robots: { follow: false, index: false }, title: "Page not found" };

/** Every unmatched URL and every `notFound()` that has no closer boundary. */
export default function NotFound() {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-6 text-center">
        <p className="font-heading text-6xl font-extrabold text-primary">404</p>
        <h1 className="mt-3 font-heading text-2xl font-extrabold text-foreground">Page not found</h1>
        <NotFoundLinks />
      </main>
      <PublicFooter />
    </>
  );
}
