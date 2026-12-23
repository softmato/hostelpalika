import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";

import { UNNAMED_BRAND } from "@/lib/client-brand";
import { requestBrand } from "@/lib/client-brand-server";
import { loadSharp } from "@/lib/sharp";

export const runtime = "nodejs";

const HEADERS = { "Cache-Control": "private, max-age=3600" };

/**
 * Every icon a browser or a Home Screen asks for on a client's address (`proxy.ts`): their
 * icon, else their logo on white, else the first letter of their name on their colour.
 * The size is in the path: after a rewrite a route is told the old address, `?` and all.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ size: string }> }) {
  const answer = await requestBrand();
  if (!answer) return new Response("Not found", { status: 404 }); // our own address

  const [wanted, kind] = (await params).size.split("-");
  const asked = Number(wanted);
  const size = [48, 180, 192, 512].includes(asked) ? asked : 192;
  const { color, iconUrl, logoUrl, name } = answer.brand ?? UNNAMED_BRAND;
  // Android paints a badge in one colour from its shape alone, so a letter on nothing.
  const badge = kind === "badge";
  const drawn = badge ? null : await picture(iconUrl, logoUrl, size, kind === "maskable").catch(() => null);

  if (drawn) return new Response(new Uint8Array(drawn), { headers: { ...HEADERS, "Content-Type": "image/png" } });

  return new ImageResponse(
    (
      <div style={{ alignItems: "center", background: badge ? "transparent" : (color ?? "#1c1917"), color: "#ffffff", display: "flex", fontSize: size * (badge ? 0.9 : 0.55), fontWeight: 700, height: "100%", justifyContent: "center", width: "100%" }}>
        {[...name][0]?.toUpperCase() ?? "H"}
      </div>
    ),
    { headers: HEADERS, height: size, width: size },
  );
}

async function picture(iconUrl: string | null, logoUrl: string | null, size: number, maskable: boolean) {
  const from = iconUrl ?? logoUrl;
  const sharp = from && (await loadSharp());
  if (!from || !sharp) return null;

  const file = await fetch(from, { signal: AbortSignal.timeout(5_000) });
  if (!file.ok) return null;

  // Android cuts a maskable icon to a circle of 80%. An icon is made to its edges; a logo needs room.
  const inside = Math.round(size * (maskable ? 0.66 : iconUrl ? 1 : 0.8));
  const mark = await sharp(Buffer.from(await file.arrayBuffer())).resize(inside, inside, { background: "#ffffff00", fit: "contain" }).png().toBuffer();

  return sharp({ create: { background: "#ffffff", channels: 3, height: size, width: size } }).composite([{ input: mark }]).png().toBuffer();
}
