"use client";

import { formatHostelTime } from "@hostel/shared/calendar/bs";
import { formatQty, STOCK_UNIT_LABELS, type StockUnit } from "@hostel/shared/expenses/stock";
import { useState } from "react";

import { useConfirm } from "@/app/_components/confirm-dialog";
import { EmptyInline, PortalPageHeader, RoleButton, SearchField } from "@/app/_components/portal-dashboard-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { browserApi } from "@/lib/browser-api";
import { usePortalResource } from "@/lib/portal-query";
import { cn } from "@/lib/utils";
import { toast } from "@/stores/toast-store";

const ENDPOINT = "/api/v1/cook/stock";
const SEARCH_FROM = 12;

type Item = {
  id: string;
  left: number;
  low: boolean;
  name: string;
  packSize: number | null;
  packUnit: StockUnit | null;
  unit: StockUnit;
};

type Line = {
  at: string;
  by: string;
  canUndo: boolean;
  entryId: string;
  itemId: string;
  kind: "USE" | "WASTE";
  name: string;
  qty: number;
  unit: StockUnit;
};

type CookStock = { hostelName: string; items: Item[]; today: Line[] };

/** The app's Kitchen inventory: tap what was taken, say how much, undo a slip the same day. No prices. */
export function CookInventoryPage() {
  const resource = usePortalResource<CookStock>(ENDPOINT, { errorMessage: "The kitchen inventory could not be loaded." });
  const { confirm, confirmDialog } = useConfirm();
  const [picked, setPicked] = useState<Item | null>(null);
  const [search, setSearch] = useState("");
  const stock = resource.data ?? null;
  const typed = search.trim().toLowerCase();
  const items = (stock?.items ?? []).filter((item) => !typed || item.name.toLowerCase().includes(typed));

  async function undo(line: Line) {
    const label = `${line.name} ${formatQty(line.qty, line.unit)}`;

    if (!(await confirm({ actionLabel: "Undo", description: "It goes back into the store.", title: `Undo ${label}?` }))) return;

    try {
      await browserApi(`${ENDPOINT}/entries/${line.entryId}/undo`, { body: "{}", method: "POST" });
      toast.success({ description: label, title: "Undone" });
      await resource.refreshAsync();
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Could not undo" });
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {confirmDialog}
      <PortalPageHeader description="Tap what you took from the store." title="Kitchen inventory" />

      {!stock ? (
        resource.state === "error" ? (
          <EmptyInline label={resource.message || "The kitchen inventory could not be loaded."} />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {Array.from({ length: 6 }, (_, index) => (
              <div className="h-24 animate-pulse rounded-2xl bg-muted" key={index} />
            ))}
          </div>
        )
      ) : stock.items.length === 0 ? (
        <EmptyInline glyph="cube" label="The store is empty. The warden adds rice, daal and oil first." />
      ) : (
        <>
          {stock.items.length >= SEARCH_FROM ? <SearchField onChange={setSearch} placeholder="Search" value={search} /> : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {items.map((item) => (
              <button
                className={cn(
                  "min-h-24 rounded-2xl border bg-card px-3 py-4 text-center transition hover:bg-muted/50 active:scale-[0.98]",
                  item.low ? "border-destructive/60" : "border-border/70",
                )}
                key={item.id}
                onClick={() => setPicked(item)}
                type="button"
              >
                <span className="block truncate font-heading text-[15px] font-semibold text-foreground">{item.name}</span>
                <span className={cn("mt-1 block text-[13px] tabular-nums", item.low ? "font-semibold text-destructive" : "text-muted-foreground")}>
                  {formatQty(item.left, item.unit)} left
                </span>
              </button>
            ))}
          </div>
          {items.length === 0 ? <EmptyInline label="Nothing with that name." /> : null}

          <section className="space-y-2">
            <h2 className="font-heading text-[15px] font-semibold">Today</h2>
            {stock.today.length === 0 ? (
              <EmptyInline label="Nothing taken out yet today." />
            ) : (
              <ul className="divide-y divide-border/60 rounded-2xl border border-border/70 bg-card px-4">
                {stock.today.map((line) => (
                  <li className="flex items-center gap-3 py-3" key={`${line.entryId}-${line.itemId}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-semibold text-foreground">
                        {line.name} {formatQty(line.qty, line.unit)}
                      </p>
                      <p className="truncate text-[12.5px] text-muted-foreground">
                        {line.kind === "WASTE" ? "Thrown away · " : ""}
                        {line.by} · {formatHostelTime(line.at)}
                      </p>
                    </div>
                    {line.canUndo ? (
                      <Button onClick={() => void undo(line)} size="sm" type="button" variant="outline">
                        Undo
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {picked ? (
        <UseDialog
          item={picked}
          onClose={() => setPicked(null)}
          onSaved={async () => {
            setPicked(null);
            await resource.refreshAsync();
          }}
        />
      ) : null}
    </div>
  );
}

function UseDialog({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"USE" | "WASTE" | null>(null);
  // One id for the whole dialog, so a second tap after a lost reply saves nothing twice.
  const [requestId] = useState(() => crypto.randomUUID());
  const typed = Number(text);
  const amount = Number.isFinite(typed) && typed > 0 ? typed : 0;
  const steps = item.unit === "KG" || item.unit === "LITRE" ? [0.5, 1, 2, 5] : [1, 2, 5, 10];
  const add = (step: number) => setText(String(Math.round((amount + step) * 1000) / 1000));

  async function save(kind: "USE" | "WASTE") {
    setBusy(kind);
    try {
      await browserApi(ENDPOINT, {
        body: JSON.stringify({
          clientRequestId: requestId,
          kind,
          lines: [{ itemId: item.id, qty: amount }],
          ...(kind === "WASTE" ? { wasteReason: "SPOILED" } : {}),
        }),
        method: "POST",
      });
      toast.success({
        description: `${item.name} ${formatQty(amount, item.unit)}`,
        title: kind === "USE" ? "Saved" : "Saved as thrown away",
      });
      await onSaved();
    } catch (error) {
      toast.error({ description: error instanceof Error ? error.message : undefined, title: "Not saved" });
      setBusy(null);
    }
  }

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{item.name}</DialogTitle>
          <DialogDescription>{formatQty(item.left, item.unit)} left in the store</DialogDescription>
        </DialogHeader>
        <label className="flex items-baseline justify-center gap-2 rounded-2xl border border-border px-4 py-3 focus-within:border-primary">
          <span className="sr-only">How much</span>
          <input
            autoFocus
            className="w-32 bg-transparent text-right font-heading text-4xl font-bold tabular-nums outline-none placeholder:text-muted-foreground/50"
            inputMode="decimal"
            onChange={(event) => setText(event.target.value.replace(/[^\d.]/g, ""))}
            placeholder="0"
            value={text}
          />
          <span className="text-lg text-muted-foreground">{STOCK_UNIT_LABELS[item.unit].many}</span>
        </label>
        <div className="flex flex-wrap justify-center gap-2">
          {steps.map((step) => (
            <Button className="h-11 min-w-14" key={step} onClick={() => add(step)} type="button" variant="outline">
              +{step === 0.5 ? "½" : step}
            </Button>
          ))}
          {item.packUnit && item.packSize ? (
            <Button className="h-11" onClick={() => add(item.packSize!)} type="button" variant="outline">
              +1 {STOCK_UNIT_LABELS[item.packUnit].one}
            </Button>
          ) : null}
          {text ? (
            <Button className="h-11" onClick={() => setText("")} type="button" variant="ghost">
              Clear
            </Button>
          ) : null}
        </div>
        {amount > item.left ? (
          <p className="text-center text-[12.5px] text-amber-700 dark:text-amber-300">More than the store has.</p>
        ) : null}
        <DialogFooter>
          <Button disabled={!amount || busy !== null} onClick={() => void save("WASTE")} type="button" variant="ghost">
            {busy === "WASTE" ? "Saving…" : "It went bad"}
          </Button>
          <RoleButton className="h-10 px-5" disabled={!amount || busy !== null} onClick={() => void save("USE")} tone="team">
            {busy === "USE" ? "Saving…" : amount ? `Used ${formatQty(amount, item.unit)}` : "Used"}
          </RoleButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
