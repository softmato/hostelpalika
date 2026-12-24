import { hostelsHere } from "@/modules/native-brand/native-brand.service";

/** Does an account also have a hostel this request's address does not open? Never on ours. Go: `Store.Elsewhere`. */
export async function hasHostelElsewhere(hostelIds: string[]) {
  return (await hostelsHere(hostelIds)).length !== hostelIds.length;
}

/** The answer to what would reach past a client's address: a login or a password opens all of a person's hostels. */
export const OUR_ADDRESS_ONLY = [
  "You also have a hostel that is not at this address. Please do this on hostelpalika.com.",
  "OUR_ADDRESS_ONLY",
  403,
] as const;
