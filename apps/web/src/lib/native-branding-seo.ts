import { PLATFORM_NAME } from "@hostel/shared/brand/brand";
import { DEFAULT_NATIVE_PRICE, type NativeList, nativePackagePrice } from "@hostel/shared/plans/native-brand";

import { absoluteUrl, formatNpr, organizationId } from "@/lib/json-ld";

/**
 * Native Branding in words, for its page's questions, its schema, the software
 * pages and `llms.txt`. Every price is worked out from the live list, so the
 * page, Google and an assistant can never say different numbers.
 */

/** The live list over the shipped one, as every page that shows a price reads it. */
export const nativeList = (live: Partial<NativeList> | undefined): NativeList => ({ ...DEFAULT_NATIVE_PRICE, ...live });

/** "From NPR 4,000 a month, and NPR 10,000 once": the web portal alone, the least a hostel can rent. */
export function nativeFromPrice(list: NativeList) {
  const { monthly, setup } = nativePackagePrice(list, []);

  return `From ${formatNpr(monthly)} a month, and ${formatNpr(setup)} once`;
}

export function nativeBrandingFaq(list: NativeList) {
  const portal = nativePackagePrice(list, []);

  return [
    {
      answer: `Your hostel rents the ${PLATFORM_NAME} software and runs it under its own name. The portal opens at your own web address with your name, logo and colour, and so do bills and receipts. You can add your own Android app, an iPhone web app, and mail from your own domain.`,
      question: "What is Native Branding?",
    },
    {
      answer: `The web portal is ${formatNpr(portal.monthly)} a month, with ${formatNpr(portal.setup)} once to set it up. Everything together, with the Android app, the iPhone web app and your own mail, is ${formatNpr(list.monthly)} a month and ${formatNpr(list.setup)} once. Six months or a year costs less per month.`,
      question: "How much does a hostel's own app cost in Nepal?",
    },
    {
      answer: `Any plan, the Free one included. Native Branding is rented on top of your ${PLATFORM_NAME} plan, and one price covers all your branches.`,
      question: "Which plan do I need?",
    },
    {
      answer: `Residents, parents and staff see your hostel's name, logo and colour. ${PLATFORM_NAME} stays in small print under the login form and at the end of documents, and "Powered by Softmato" shows when the app opens.`,
      question: `Will people still see the name ${PLATFORM_NAME}?`,
    },
    {
      answer: `Custom Branding puts your name, logo and a colour theme inside ${PLATFORM_NAME}. Native Branding gives you your own address and your own app, and includes everything in Custom Branding.`,
      question: "How is it different from Custom Branding?",
    },
    {
      answer: `${PLATFORM_NAME}'s name and look come back after 3 days. Your residents, rooms, bills and logins stay as they are.`,
      question: "What happens if I stop paying for it?",
    },
  ];
}

export function nativeBrandingJsonLd(list: NativeList) {
  const url = absoluteUrl("/native-branding");
  const offer = (name: string, price: { monthly: number; setup: number }) => ({
    "@type": "Offer",
    name,
    priceSpecification: [
      { "@type": "UnitPriceSpecification", price: price.monthly, priceCurrency: "NPR", unitText: "MONTH" },
      { "@type": "UnitPriceSpecification", name: "Setup, once", price: price.setup, priceCurrency: "NPR" },
    ],
    url,
  });

  return {
    "@context": "https://schema.org",
    "@id": `${url}#service`,
    "@type": "Service",
    areaServed: { "@type": "Country", name: "Nepal" },
    description: `A hostel in Nepal runs the ${PLATFORM_NAME} software under its own name: its own web address, app and mail.`,
    isRelatedTo: { "@id": `${absoluteUrl("/hostel-management-software")}#software` },
    name: "Native Branding",
    offers: [offer("Web portal", nativePackagePrice(list, [])), offer("Web portal, apps and mail", list)],
    provider: { "@id": organizationId() },
    serviceType: "White label hostel management software",
    url,
  };
}
