import { photosNeeded } from "@hostel/constants/kyc-ne";

/**
 * KYC order. Until our team approves it, only the six required steps are on
 * screen, easiest first: one tap, then the map, room types before their photos,
 * documents and the signature last. The rest opens after approval, in chapters.
 * A key the server adds later lands in a trailing "More" chapter, never lost.
 */
export const KYC_REQUIRED = ["details", "location", "rates", "photos", "documents", "agreement"];

export const KYC_CHAPTERS = [
  { keys: ["details", "location", "facilities", "photos"], title: "Your hostel" },
  { keys: ["rates", "rooms"], title: "Rooms & price" },
  { keys: ["food", "rules"], title: "Daily life" },
  { keys: ["payments", "payout", "opening"], title: "Money" },
  { keys: ["documents", "agreement"], title: "Verify" },
] as const;

type Step = { done: boolean; key: string; required?: boolean };
type Kyc<T extends Step> = { review?: { status: string } | null; steps: T[] };

/** The server's steps grouped into chapters, in chapter order. */
export function kycChapters<T extends Step>(steps: T[]): { steps: T[]; title: string }[] {
  const known = new Set<string>(KYC_CHAPTERS.flatMap((chapter) => [...chapter.keys]));
  const chapters = KYC_CHAPTERS.map((chapter) => ({
    steps: chapter.keys.flatMap((key) => steps.filter((step) => step.key === key)),
    title: chapter.title as string,
  }));
  const extra = steps.filter((step) => !known.has(step.key));
  return [...chapters, { steps: extra, title: "More" }].filter((chapter) => chapter.steps.length);
}

/** Being reviewed or not sent yet: the required steps are the whole job. */
export const kycPending = (kyc: Kyc<Step>) => Boolean(kyc.review) && kyc.review?.status !== "APPROVED";

/** The steps on screen, in walking order. */
export function kycOrder<T extends Step>(kyc: Kyc<T>): T[] {
  if (!kycPending(kyc)) return kycChapters(kyc.steps).flatMap((chapter) => chapter.steps);
  const at = (key: string) => (KYC_REQUIRED.includes(key) ? KYC_REQUIRED.indexOf(key) : KYC_REQUIRED.length);
  return kyc.steps.filter((step) => step.required).sort((a, b) => at(a.key) - at(b.key));
}

/** How far along, counting only the steps on screen, and the one to do next. */
export function kycProgress(kyc: Kyc<Step>) {
  const order = kycOrder(kyc);
  const done = order.filter((step) => step.done).length;
  return {
    done,
    left: order.length - done,
    next: order.find((step) => !step.done)?.key ?? null,
    percent: order.length ? Math.round((done / order.length) * 100) : 0,
    total: order.length,
  };
}

/** What an unfinished required step still wants, in a few words. */
export function kycNeed(
  kyc: { documents: { status: string; type: string }[]; minPhotos: number; photoCount: number },
  key: string,
) {
  if (key === "photos") return photosNeeded(kyc.photoCount, kyc.minPhotos);
  if (key === "documents") {
    const sent = kyc.documents.filter((doc) => doc.status !== "REJECTED").map((doc) => /pan|vat/i.test(doc.type));
    return sent.includes(false) ? "Add your PAN / VAT" : sent.includes(true) ? "Add your ID" : "Add your ID and PAN / VAT";
  }
  return NEEDS[key] ?? "Not finished";
}

const NEEDS: Record<string, string> = {
  agreement: "Write your name, sign and tick",
  details: "Choose one",
  location: "Set the pin, area and city",
  rates: "Add a room type and its rent",
};

/** Where Next goes from `key`: the next step not done after it, or null (back to the list). */
export function nextOpenStep(kyc: Kyc<Step>, key: string) {
  const order = kycOrder(kyc);
  const at = order.findIndex((step) => step.key === key);
  return order.slice(at + 1).find((step) => !step.done)?.key ?? null;
}
