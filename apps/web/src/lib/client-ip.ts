import { safeEqual } from "@/lib/cron-auth";

/**
 * The visitor's address, for login limits and the audit trail. When this site stands in
 * for the VPS, our Cloudflare Worker (server/deploy/switch) is the caller, and Vercel puts
 * the Worker's address in `x-forwarded-for`: every visitor would share one login limit.
 * The Worker names the real one in `x-visitor-ip`, believed only beside `STANDBY_KEY`.
 */
export function clientIp(request: { headers: Headers }): string | undefined {
  const key = process.env.STANDBY_KEY?.trim();
  const visitor = request.headers.get("x-visitor-ip")?.trim();

  if (key && visitor && safeEqual(request.headers.get("x-standby-key") ?? "", key)) return visitor;

  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    undefined
  );
}
