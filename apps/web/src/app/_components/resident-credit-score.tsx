"use client";

import { formatHostelDate } from "@hostel/shared/calendar/bs";

import { usePortalResource } from "@/lib/portal-query";
import { SectionCard } from "./portal-dashboard-ui";

type CreditScore = {
  approved: number;
  history: { invoiceId: string; paidAt: string; period: string; points: number }[];
  rules: { days: string; points: number }[];
  score: number;
  shared: number;
};

/** The resident's credit score: the number, what earns points, and the last payments that did. */
export function ResidentCreditScore() {
  const { data } = usePortalResource<CreditScore>("/api/v1/resident/credit-score");

  if (!data) return null;

  return (
    <SectionCard title="Credit score">
      <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
        <div>
          <p className="font-heading text-4xl font-bold tabular-nums text-role-team">{data.score}</p>
          <p className="text-[12.5px] text-muted-foreground">
            {data.shared} shared · {data.approved} approved
          </p>
        </div>
        <dl className="grid min-w-44 flex-1 gap-1 text-[13px]">
          {data.rules.map((rule) => (
            <div className="flex justify-between gap-4" key={rule.days}>
              <dt className="text-muted-foreground">Pay in day {rule.days}</dt>
              <dd className="font-semibold tabular-nums">{rule.points} points</dd>
            </div>
          ))}
        </dl>
        {data.history.length > 0 ? (
          <ul className="grid min-w-52 flex-1 gap-1 text-[13px]">
            {data.history.slice(0, 5).map((row) => (
              <li className="flex justify-between gap-4" key={row.invoiceId}>
                <span className="text-muted-foreground">Paid {formatHostelDate(row.paidAt)}</span>
                <span className="font-semibold tabular-nums text-role-team">+{row.points}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </SectionCard>
  );
}
