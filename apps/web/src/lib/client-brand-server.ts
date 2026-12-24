import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import type { BrandAnswer } from "@hostel/shared/brand/client-brand";

import { BRAND_HOST_HEADER, clientHost } from "@/lib/client-brand";
import { serverBreaker } from "@/lib/server-api";

export type { BrandAnswer };

/** With the API's own 30 s, a brand that is switched off shows within a minute. */
const TTL_MS = 30_000;
const kept = new Map<string, { answer: BrandAnswer | null; at: number }>();

async function ask(host: string, cookie?: string | null) {
  const response = await serverBreaker().fetch(`/api/v1/public/brand?host=${encodeURIComponent(host)}`, {
    cache: "no-store",
    // A session made on a client's address is good only there, so it says where it is from.
    headers: { accept: "application/json", ...(cookie ? { [BRAND_HOST_HEADER]: host, cookie } : {}) },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Brand of ${host}: API ${response.status}`);

  return ((await response.json()) as { data: BrandAnswer }).data;
}

/**
 * Whose address this is and what it may show, or null: nobody's. Kept in memory, because
 * every request on a client's address asks; the last good answer stands while the API is
 * down. In Preview the answer depends on who asks, so a signed-in reader's is never kept.
 */
export async function brandAt(host: string, cookie?: string | null): Promise<BrandAnswer | null> {
  const last = kept.get(host);
  let answer = last?.answer ?? null;

  if (!last || Date.now() - last.at >= TTL_MS) {
    try {
      answer = await ask(host);
    } catch (error) {
      if (!last) throw error;
    }
    // ponytail: emptied when full, so made-up names cannot fill the memory; clients are few.
    if (kept.size > 500) kept.clear();
    kept.set(host, { answer, at: Date.now() });
  }

  return answer?.state === "PREVIEW" && cookie ? ask(host, cookie).catch(() => answer) : answer;
}

/**
 * A link to our site made before its hostel had an address of its own opens there now (G3).
 * `link` is what the API finds the hostel by (`GET /public/brand?link=`), `page` the page asked for.
 */
export async function openAtTheirs(link: string, page = link) {
  const incoming = await headers();
  if (clientHost(incoming)) return;

  const brand = await serverBreaker()
    .fetch(`/api/v1/public/brand?link=${encodeURIComponent(link)}`, { cache: "no-store", headers: { accept: "application/json" } })
    .then(async (response) => (response.ok ? ((await response.json()) as { data: BrandAnswer }).data.brand : null))
    // The page works here too.
    .catch(() => null);

  if (!brand?.host) return;
  const port = incoming.get("host")?.split(":")[1];
  redirect(`${port ? `http://${brand.host}:${port}` : `https://${brand.host}`}${page}`);
}

/** The client address this page is being rendered on, and its brand; null on ours. */
export const requestBrand = cache(async () => {
  const incoming = await headers();
  const host = clientHost(incoming);

  return host ? await brandAt(host, incoming.get("cookie")) : null;
});
