"use client";

import { useMemo } from "react";

import { workspaceSlug } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";

export type SiblingHostel = { branchLabel: string; id: string; isBranch: boolean; name: string; slug: string };

/**
 * The other hostels this account may open — an owner's main hostel and branches,
 * minus the one the page is working in, main first. Empty for a single hostel
 * and for a warden who holds only one, so the "copy from" buttons never show.
 */
export function useSiblingHostels(): SiblingHostel[] {
  const resource = usePortalResource<{ hostels: SiblingHostel[] }>("/api/v1/account/workspaces");

  return useMemo(() => {
    const here = workspaceSlug();
    const all = resource.data?.hostels ?? [];
    const current = all.find((hostel) => hostel.slug === here) ?? (here ? null : all.find((hostel) => !hostel.isBranch));

    return all.filter((hostel) => hostel.id !== current?.id);
  }, [resource.data]);
}

/** "Wow Residency — Koteshwor" style label: the branch's own key when it has one. */
export function siblingLabel(hostel: SiblingHostel) {
  return hostel.isBranch ? hostel.branchLabel || hostel.name : `${hostel.name} (main)`;
}
