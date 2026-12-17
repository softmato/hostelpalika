"use client";

import { MEAL_TYPES, ROUTINE_DAYS, type MealType, type RoutineDay } from "@hostel/shared/food/sample-week";
import { useState } from "react";

import { Building2, Copy } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { browserApi } from "@/lib/browser-api";
import { hostelAdminEndpoints } from "@/lib/hostel-admin-endpoints";
import { siblingLabel, useSiblingHostels, type SiblingHostel } from "@/lib/use-sibling-hostels";

import type { FoodRoutineView } from "./food-week-editor";

const MEAL_LABELS: Record<MealType, string> = { BREAKFAST: "Breakfast", DINNER: "Dinner", LUNCH: "Lunch", SNACKS: "Snacks" };
const titleCase = (value: string) => value.charAt(0) + value.slice(1).toLowerCase();

/**
 * "Copy from branch": pick one of the account's other hostels, see its weekly
 * menu in a table, and Add this menu to replace the hostel the page is in. It
 * reads the other hostel with that hostel's `x-hostel-id`, so the server only
 * answers for hostels the account really holds, and saves through the same
 * routine PUT the editor uses.
 */
export function CopyMenuFromBranch({ onCopied }: { onCopied: (routine: FoodRoutineView) => void | Promise<void> }) {
  const siblings = useSiblingHostels();
  const [from, setFrom] = useState<SiblingHostel | null>(null);
  const [routine, setRoutine] = useState<FoodRoutineView | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (siblings.length === 0) return null;

  async function open(hostel: SiblingHostel) {
    setFrom(hostel);
    setRoutine(null);
    setError("");
    setLoading(true);

    try {
      const result = await browserApi<{ routine: FoodRoutineView | null }>(hostelAdminEndpoints.foodRoutine, {
        headers: { "x-hostel-id": hostel.id },
      });

      setRoutine(result.routine);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load that menu.");
    } finally {
      setLoading(false);
    }
  }

  async function add() {
    if (!routine) return;

    setBusy(true);
    setError("");

    try {
      await browserApi(hostelAdminEndpoints.foodRoutine, {
        body: JSON.stringify({
          meals: routine.meals.map((meal) => ({
            dayOfWeek: meal.dayOfWeek,
            items: meal.items,
            mealType: meal.mealType,
            note: meal.note || undefined,
          })),
          monthEndSpecial: {
            items: routine.monthEndSpecial?.items ?? [],
            note: routine.monthEndSpecial?.note || undefined,
          },
          timings: Object.fromEntries(Object.entries(routine.timings ?? {}).filter(([, value]) => value)),
        }),
        method: "PUT",
      });
      setFrom(null);
      await onCopied(routine);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The menu did not copy.");
    } finally {
      setBusy(false);
    }
  }

  const cell = (day: RoutineDay, meal: MealType) =>
    routine?.meals.find((row) => row.dayOfWeek === day && row.mealType === meal)?.items.join(", ") ?? "";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" type="button" variant="outline">
            <Copy className="size-3.5" />
            Copy from branch…
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {siblings.map((hostel) => (
            <DropdownMenuItem key={hostel.id} onSelect={() => void open(hostel)}>
              <Building2 className="size-4" />
              {siblingLabel(hostel)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog onOpenChange={(next) => !next && !busy && setFrom(null)} open={Boolean(from)}>
        <DialogContent className="sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>{from ? `${siblingLabel(from)} — weekly menu` : "Weekly menu"}</DialogTitle>
            <DialogDescription>Add this menu to replace the menu of the hostel you are in. You can still edit it after.</DialogDescription>
          </DialogHeader>

          {loading ? <div className="h-64 animate-pulse rounded-xl bg-muted" /> : null}
          {!loading && !routine?.meals.length ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {error || "This hostel has no weekly menu yet."}
            </p>
          ) : null}
          {!loading && routine?.meals.length ? (
            <div className="max-h-[60vh] overflow-auto rounded-lg border border-border">
              <table className="w-full min-w-[760px] border-collapse text-sm">
                <thead>
                  <tr className="bg-muted/50 text-left">
                    <th className="w-24 px-3 py-2.5 font-semibold">Day</th>
                    {MEAL_TYPES.map((meal) => (
                      <th className="px-3 py-2.5 font-semibold" key={meal}>
                        {MEAL_LABELS[meal]}
                        <span className="block text-[11px] font-normal text-muted-foreground">{routine.timings?.[meal]}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROUTINE_DAYS.map((day) => (
                    <tr className="border-t border-border align-top" key={day}>
                      <td className="px-3 py-2.5 font-semibold">{titleCase(day)}</td>
                      {MEAL_TYPES.map((meal) => (
                        <td className="px-3 py-2.5 text-[13px]" key={meal}>
                          {cell(day, meal) || <span className="text-muted-foreground">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {routine.monthEndSpecial?.items.length ? (
                    <tr className="border-t border-border bg-muted/30">
                      <td className="px-3 py-2.5 font-semibold">Month end</td>
                      <td className="px-3 py-2.5 text-[13px]" colSpan={4}>
                        {routine.monthEndSpecial.items.join(", ")}
                        {routine.monthEndSpecial.note ? ` · ${routine.monthEndSpecial.note}` : ""}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}
          {error && routine ? <p className="text-sm text-destructive">{error}</p> : null}

          <DialogFooter>
            <Button disabled={busy} onClick={() => setFrom(null)} type="button" variant="outline">
              Cancel
            </Button>
            <Button disabled={busy || loading || !routine?.meals.length} onClick={() => void add()} type="button">
              {busy ? "Adding…" : "Add this menu"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
