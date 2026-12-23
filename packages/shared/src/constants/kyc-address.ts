export type KycAddress = { address: string; area: string; city: string; province: string };

const same = (a: string, b?: string) => a.trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** The address to start from. A city with no area is the old "Kathmandu" default, never the owner's word. */
export function savedAddress(location: Partial<KycAddress>): KycAddress {
  const area = location.area?.trim() ?? "";
  return { address: location.address ?? "", area, city: area ? (location.city ?? "") : "", province: area ? (location.province ?? "") : "" };
}

/**
 * The address under a pin that just moved. In the same city the owner's own
 * words stay; in another one the map's replace them, so a pin in Birgunj no
 * longer reads "Kathmandu".
 */
export function addressFromPin(current: KycAddress, hit?: Partial<KycAddress>): KycAddress {
  if (!hit) return current;
  const stays = Boolean(current.area) && (!hit.city || same(current.city, hit.city));
  return {
    address: (stays && current.address) || hit.address || "",
    area: (stays && current.area) || hit.area || "",
    city: (stays && current.city) || hit.city || "",
    province: hit.province || (stays ? current.province : ""),
  };
}
