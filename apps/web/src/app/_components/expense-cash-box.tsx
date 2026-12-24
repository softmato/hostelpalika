"use client";

import { useMemo } from "react";

import { DetailField, EmptyInline } from "@/app/_components/portal-dashboard-ui";
import { currency, LoadingRows } from "@/app/_components/shared-ui";
import { MediaButton } from "@/components/media-lightbox";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { apiUrl } from "@/lib/api-url";
import { formatBsDate } from "@/lib/hostel-day";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";

type CashRow = {
  amount: number;
  cashStatus: "ACCEPTED" | "DECLINED" | "PENDING" | null;
  category: string;
  categoryLabel: string;
  id: string;
  photoAssetId: string | null;
  spentOn: string;
  status: "RECORDED" | "VOID";
  what: string;
};

type CashBox = {
  rows: CashRow[];
  wallet: { given: number; left: number; name: string; pending: number; spent: number; userId: string };
};

const HANDOVER = { ACCEPTED: "Cash given", DECLINED: "Not received", PENDING: "Waiting for them" } as const;

/** One warden's cash box: what is left, and every rupee given and spent behind it. */
export function CashBoxSheet({
  onClose,
  onGiveCash,
  userId,
}: {
  onClose: () => void;
  /** The owner's button. A warden reading their own box gets none. */
  onGiveCash?: (userId: string) => void;
  /** `"mine"` is the reader's own box; the server ignores any other id a warden sends. */
  userId: string | null;
}) {
  const resource = usePortalResource<CashBox>(
    userId ? `/api/v1/hostel-admin/expenses/wallet${userId === "mine" ? "" : `?userId=${userId}`}` : null,
    { errorMessage: "Could not load the cash box." },
  );
  const box = userId ? (resource.data ?? null) : null;
  const days = useMemo(() => {
    const map = new Map<string, CashRow[]>();
    for (const row of box?.rows ?? []) map.set(row.spentOn, [...(map.get(row.spentOn) ?? []), row]);
    return [...map];
  }, [box]);
  const left = box?.wallet.left ?? 0;

  return (
    <Sheet onOpenChange={(open) => (open ? undefined : onClose())} open={userId !== null}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-md" side="right">
        <SheetHeader className="border-b border-border/60 p-4 pr-12">
          <SheetTitle className="truncate text-base">{box?.wallet.name ?? "Cash box"}</SheetTitle>
          <SheetDescription>Cash given and spent</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 p-4">
          {resource.state === "loading" ? <LoadingRows /> : null}
          {resource.state === "error" ? <EmptyInline label={resource.message || "Could not load the cash box."} /> : null}
          {box ? (
            <>
              <div>
                <p className="text-[12.5px] text-muted-foreground">{left < 0 ? "Hostel owes them" : "Cash left"}</p>
                <p className={cn("font-heading text-3xl font-semibold tabular-nums", left < 0 ? "text-destructive" : "text-foreground")}>
                  {currency(Math.abs(left))}
                </p>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <DetailField label="Given" value={currency(box.wallet.given)} />
                  <DetailField label="Spent" value={currency(box.wallet.spent)} />
                  <DetailField label="Waiting" value={currency(box.wallet.pending)} />
                </div>
                {onGiveCash ? (
                  <Button className="mt-4 w-full" onClick={() => onGiveCash(box.wallet.userId)}>
                    Give cash
                  </Button>
                ) : null}
              </div>
              {days.length === 0 ? <EmptyInline glyph="wallet" label="Nothing given or spent yet." /> : null}
              {days.map(([day, rows]) => (
                <section key={day}>
                  <h3 className="mb-1 text-[12.5px] font-medium text-muted-foreground">
                    {formatBsDate(new Date(`${day}T00:00:00.000Z`))}
                  </h3>
                  <ul className="divide-y divide-border/60 rounded-xl border border-border/70 px-3">
                    {rows.map((row) => {
                      const given = row.category === "STAFF_CASH";
                      const dead = row.status === "VOID" || row.cashStatus === "DECLINED";

                      return (
                        <li className="flex items-center justify-between gap-3 py-2.5" key={row.id}>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-foreground">
                              {given ? HANDOVER[row.cashStatus ?? "ACCEPTED"] : row.what || row.categoryLabel}
                            </p>
                            <p className="truncate text-[12.5px] text-muted-foreground">
                              {row.status === "VOID" ? "Cancelled" : given ? row.what : row.what ? row.categoryLabel : ""}
                              {row.photoAssetId ? (
                                <MediaButton
                                  className="ml-1 font-medium text-role-admin underline-offset-4 hover:underline"
                                  item={{ kind: "image", src: apiUrl(`/api/v1/files/${row.photoAssetId}/url`), title: "Bill photo" }}
                                  label="Open the bill photo"
                                >
                                  Bill
                                </MediaButton>
                              ) : null}
                            </p>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 text-sm font-semibold tabular-nums",
                              dead ? "text-muted-foreground line-through" : given ? "text-emerald-700 dark:text-emerald-400" : "text-foreground",
                            )}
                          >
                            {given ? "+" : "−"}
                            {currency(row.amount)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
