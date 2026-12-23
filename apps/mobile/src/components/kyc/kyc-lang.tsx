import { createContext, useCallback, useContext } from "react";

import { type KycLang, kycText } from "@hostel/constants/kyc-ne";

/** The language the KYC screens are read in; English everywhere outside them. */
export const KycLangContext = createContext<KycLang>("en");

/** `t("Next")` → the same words in the chosen language (`packages/shared/.../kyc-ne.ts`). */
export function useKycText() {
  const lang = useContext(KycLangContext);
  return useCallback((text: string) => kycText(lang, text), [lang]);
}
