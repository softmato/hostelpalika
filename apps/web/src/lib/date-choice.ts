"use client";

import { showEnglishDates } from "@hostel/shared/calendar/bs";

/** Nepali or English dates in the portals: this browser's own choice, as the app keeps it on the phone. */
const KEY = "hostelpalika.dates";

export type DateChoice = "AD" | "BS";

export function dateChoice(): DateChoice {
  try {
    return localStorage.getItem(KEY) === "AD" ? "AD" : "BS";
  } catch {
    return "BS";
  }
}

/** Every date on the page is already drawn, so the page is loaded again in the new calendar. */
export function pickDates(next: DateChoice) {
  try {
    localStorage.setItem(KEY, next);
    location.reload();
  } catch {
    // Private mode: nothing to keep it in.
  }
}

if (typeof window !== "undefined") showEnglishDates(dateChoice() === "AD");
