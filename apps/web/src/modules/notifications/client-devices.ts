import { brandFamily, nativeBrands, nativeBrandShowsTo } from "@/modules/native-brand/native-brand.service";

/** HostelPalika's own messages: never in a client's app while it wears the client's name. */
const OURS = new Set(["COMMUNITY", "PLATFORM", "STORE_ORDER"]);

type Device = {
  /** The client whose app or address registered it; absent in ours. See `DeviceToken.client`. */
  client?: string | null;
  deviceId?: string | null;
  platform?: string;
  userId?: unknown;
};

/**
 * One phone, one app (docs/NATIVE_BRANDING.md H4). A person may have our app and their hostel's
 * own app on one phone. Their hostel's message goes to the hostel's app, everything else to ours,
 * and to the other one only where the first is missing. An urgent message rings both, because an
 * app that was removed keeps its row until Expo reports it, and so do browsers, because two
 * computers can look the same. Go: `Sender.oneApp`.
 */
export async function oneAppPerPhone<T extends Device>(devices: T[], message: { category: string; hostelId?: string; priority?: string }) {
  if (!devices.some((device) => device.client)) return devices;

  const brands = new Map((await nativeBrands()).map((row) => [row.slug, row]));
  const now = new Date();

  const rank = async (device: Device) => {
    if (!device.client) return 2;
    const row = brands.get(device.client);
    // Switched off or gone, it is HostelPalika by another icon.
    if (!row || !nativeBrandShowsTo(row, String(device.userId), now)) return 1;
    if (!message.hostelId) return OURS.has(message.category) ? 0 : 1;

    // Another hostel's message could not even be opened there.
    return (await brandFamily(row.hostelId.toString())).has(message.hostelId) ? 3 : 0;
  };
  // `isHighPriority` in `push.service.ts`, which imports this file.
  const everywhere = [message.priority, message.category].includes("URGENT") || message.priority === "HIGH" || message.category === "SOS";

  const byPerson = new Map<string, { device: T; rank: number }[]>();
  for (const device of devices) {
    const mine = byPerson.get(String(device.userId)) ?? [];
    mine.push({ device, rank: await rank(device) });
    byPerson.set(String(device.userId), mine);
  }

  return [...byPerson.values()].flatMap((mine) =>
    mine
      .filter((one) => one.rank > 0 && (everywhere || one.device.platform === "WEB" || !mine.some((other) =>
        other.rank > one.rank && other.device.platform === one.device.platform &&
        // The model of the phone. An install that does not say yet may be any of them.
        (!other.device.deviceId || !one.device.deviceId || other.device.deviceId === one.device.deviceId))))
      .map((one) => one.device));
}
