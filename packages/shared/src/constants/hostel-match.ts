import { NEPAL_COLLEGES } from "./nepal-colleges";

/** "Matches for you": published hostels ranked against somebody's own "Talk to an expert" answers. Web and app. */

export type MatchableHostel = {
  comparison?: { monthlyFee?: { max?: number; min?: number }; ratingSummary?: { averageRating?: number | null } };
  coordinates?: { lat: number; lng: number } | null;
  pricing?: { monthlyRentMax?: number; monthlyRentMin?: number };
};

export type HostelMatch<H = MatchableHostel> = {
  distanceKm: number | null;
  hostel: H;
  /** null when there isn't enough data on either side to judge fit. */
  withinBudget: boolean | null;
};

/** Straight line, on a sphere. */
function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;

  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** "8k" / "8 thousand" / "8,000" / "8 hajar" → 8000. */
export function parseAmount(raw: string, suffix?: string): number {
  const base = Number(raw.replace(/[, ]/g, ""));
  if (!Number.isFinite(base)) {
    return Number.NaN;
  }

  const isThousands = suffix ? /^(k|thousand|hajar|hazar)$/i.test(suffix.trim()) : false;

  // A bare number under 1000 in a rent query is almost always thousands
  // ("under 8" means 8000), while 8000 is already absolute.
  if (isThousands || base < 1000) {
    return base * 1000;
  }

  return base;
}

export const AMOUNT = String.raw`(\d[\d,]*)\s*(k|thousand|hajar|hazar)?`;

type BudgetRange = { max: number; min: number };

/**
 * "8000-12000" / "8k-12k" / "10000" / "under 10k" → a range. A single figure
 * reads as a ceiling, with headroom below it so hostels just under it aren't
 * excluded. The same amount
 * grammar as the hero search.
 */
export function parseBudgetRange(text: string | null | undefined): BudgetRange | null {
  if (!text?.trim()) {
    return null;
  }

  const range = text.match(new RegExp(String.raw`${AMOUNT}\s*(?:-|–|to)\s*${AMOUNT}`, "i"));
  if (range) {
    const a = parseAmount(range[1], range[2]);
    const b = parseAmount(range[3], range[4]);
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) {
      return { max: Math.max(a, b), min: Math.min(a, b) };
    }
  }

  const single = text.match(new RegExp(AMOUNT, "i"));
  if (single) {
    const value = parseAmount(single[1], single[2]);
    if (Number.isFinite(value) && value > 0) {
      return { max: value, min: value * 0.6 };
    }
  }

  return null;
}

function hostelRentRange(hostel: MatchableHostel): BudgetRange | null {
  const fee = hostel.comparison?.monthlyFee;
  const min = fee?.min ?? hostel.pricing?.monthlyRentMin;
  const max = fee?.max ?? hostel.pricing?.monthlyRentMax ?? min;

  if (!min && !max) {
    return null;
  }

  return { max: max ?? min ?? 0, min: min ?? max ?? 0 };
}

/** 1 when the ranges overlap, decaying smoothly (not a hard cliff) as the gap grows. */
function budgetScore(hostel: MatchableHostel, budget: BudgetRange | null): number {
  if (!budget) {
    return 0.5;
  }

  const rent = hostelRentRange(hostel);
  if (!rent) {
    return 0.4;
  }

  const overlap = Math.min(budget.max, rent.max) - Math.max(budget.min, rent.min);
  if (overlap >= 0) {
    return 1;
  }

  const gap = -overlap;
  const scale = Math.max(budget.max - budget.min, budget.max * 0.25, 2000);
  return Math.max(0, 1 - gap / scale);
}

/** Kathmandu-valley scale: "walkable" (~1km) scores near 1, ~8km+ trails off. */
function proximityScore(
  hostel: MatchableHostel,
  collegeName: string | null | undefined,
): { distanceKm: number | null; score: number } {
  const college = collegeName
    ? NEPAL_COLLEGES.find((item) => item.name === collegeName)
    : undefined;

  if (!college || !hostel.coordinates) {
    return { distanceKm: null, score: 0.5 };
  }

  const distanceKm = kmBetween(hostel.coordinates, college.coordinates);
  return { distanceKm, score: Math.max(0, 1 - distanceKm / 8) };
}

/**
 * Ranks published hostels against a visitor's "Talk to an Expert" answers,
 * using only the two hard signals available on both sides of the data —
 * budget and distance from their preferred college. `environment` and
 * `likedSpots` have no matching hostel field yet, so callers should show
 * those as context under a suggestion rather than treat this ranking as
 * reflecting them.
 */
export function topHostelMatches<H extends MatchableHostel>(
  hostels: H[],
  request: { budgetRange: string | null; preferredCollege: string | null } | null,
  limit = 3,
): HostelMatch<H>[] {
  if (!request) {
    return [];
  }

  const budget = parseBudgetRange(request.budgetRange);

  return hostels
    .map((hostel) => {
      const rent = hostelRentRange(hostel);
      const points = budgetScore(hostel, budget);
      const proximity = proximityScore(hostel, request.preferredCollege);

      return {
        distanceKm: proximity.distanceKm,
        hostel,
        rating: hostel.comparison?.ratingSummary?.averageRating ?? 0,
        score: points * 0.5 + proximity.score * 0.5,
        withinBudget: budget && rent ? points >= 1 : null,
      };
    })
    .sort((a, b) => b.score - a.score || b.rating - a.rating)
    .slice(0, limit)
    .map(({ distanceKm, hostel, withinBudget }) => ({ distanceKm, hostel, withinBudget }));
}
