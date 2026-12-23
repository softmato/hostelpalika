import type { PublicHostel } from "@/app/_components/public-hostel-data";
import type { HostelMatch as Match } from "@hostel/shared/constants/hostel-match";

/** Shared with the app: `packages/shared/src/constants/hostel-match.ts`. */
export { parseBudgetRange, topHostelMatches } from "@hostel/shared/constants/hostel-match";

export type HostelMatch = Match<PublicHostel>;
