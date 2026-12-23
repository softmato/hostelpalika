import { Linking, Platform } from "react-native";

import type { ClientBrand } from "@hostel/brand/client-brand";

/**
 * Opens a hostel's own portal from HostelPalika's app: its app in the store, or its page that
 * says how to get it. They sign in there. The web app's stand-in is `web/open-portal.ts`.
 */
export async function openPortal(host: string, brand: ClientBrand) {
  const store = Platform.OS === "ios" ? brand.iosUrl : brand.androidUrl;

  await Linking.openURL(store ?? `https://${host}/get-app`);
}
