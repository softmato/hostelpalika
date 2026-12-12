import { requireOptionalNativeModule } from "expo-modules-core";
import { Linking, Platform } from "react-native";

/**
 * Opening a banking app on a Fonepay QR, from the checkout screen.
 *
 * Android: through `HostelHubBankApps`, which keeps the scheme's case and pins
 * the intent to the bank's package (`modules/hostelhub-bank-apps`). A plain
 * `Linking.openURL` lowercases the scheme and no bank app answers. A build
 * without the module (older than the one that added it) answers `null` here and
 * falls back to `Linking`, which may open nothing; the QR on screen is always the
 * route that works.
 *
 * iOS matches schemes case-insensitively, so `Linking` is enough there.
 */

type NativeBankApps = { open(link: string, packageName: string): Promise<boolean> };

const native = requireOptionalNativeModule<NativeBankApps>("HostelHubBankApps");

export type BankAppLink = { deeplink: string; intent: string | null; name: string };

/** The package an `intent:` URL is pinned to, as the server built it. */
export function intentPackage(intent: string | null): string | null {
  return intent ? (/;package=([A-Za-z]\w*(?:\.[A-Za-z]\w*)+);end$/.exec(intent)?.[1] ?? null) : null;
}

/** Whether the bank's app opened. Never throws. */
export async function openBankApp(bank: BankAppLink): Promise<boolean> {
  const pkg = intentPackage(bank.intent);

  if (Platform.OS === "android" && native && pkg) {
    try {
      return await native.open(bank.deeplink, pkg);
    } catch {
      return false;
    }
  }

  try {
    await Linking.openURL(bank.deeplink);

    return true;
  } catch {
    return false;
  }
}
