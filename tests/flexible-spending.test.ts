import { expect, it } from "vitest";
import { buildCashflow } from "@/lib/simple-cashflow";
import { flexibleSpending } from "@/lib/flexible-spending";
import type { Category, OverviewPayload, TransactionWithCategory, CostType } from "@/lib/types";

const range = { from: new Date(2026, 3, 10), to: new Date(2026, 4, 9) };
const cats = [
  { id: 1, costType: "fixed" },
  { id: 2, costType: "variable" },
  { id: 3, needType: "saving" },
  { id: 4, budgetMode: "budgeted" },
  { id: 5, costType: "fixed" },
].map((c) => ({ kind: "expense", ...c })) as unknown as Category[];
const row = (categoryId: number | null, minor: number, costTypeOverride?: CostType) =>
  ({
    categoryId,
    chargedCurrency: "ILS",
    status: "completed",
    date: "2026-04-20",
    kind: "expense",
    costTypeOverride,
    cashflow: [{ categoryId, kind: "expense", minor }],
  }) as TransactionWithCategory;
const make = (rows: TransactionWithCategory[], income = 12000) =>
  buildCashflow(
    rows,
    cats,
    [
      { categoryId: 1, monthlyAmount: 6000, isAuto: false },
      { categoryId: 3, monthlyAmount: 1000, isAuto: false },
    ],
    { categories: [], totals: { income } } as unknown as OverviewPayload,
    range,
    new Date(2026, 3, 26),
  );
const reserve = {
  id: 1,
  name: "Fixture",
  amount: 2000,
  everyMonths: 12,
  nextDue: "2026-06",
  savedSoFar: 500,
  autoKey: null,
};
it("keeps fixed bills, savings and tracked spending distinct on a shifted month", () => {
  const cf = make([
    row(1, -350000),
    row(3, -100000),
    row(2, -220000),
    row(4, -40000),
    row(2, 10000),
  ]);
  expect(flexibleSpending(cf, [reserve], "2026-04-26", "2026-05-09")).toMatchObject({
    remaining: 200000,
    week: 100000,
    days: 14,
    reserve: 50000,
    flexible: 250000,
  });
});
it("does not use a different bill's overspend to cover a future commitment", () => {
  const cf = make([
    row(5, -50000),
    row(2, -10000, "fixed"),
    row(2, -2000),
    row(1, -3000, "variable"),
    row(2, -1000, "unplanned"),
  ]);
  expect(cf.fixed.spent).toBe(600);
  expect(cf.variable.spent).toBe(60);
  expect(flexibleSpending(cf, [], "2026-05-08", "2026-05-09")).toMatchObject({
    remaining: 434000,
    week: 434000,
    days: 2,
    fixed: 660000,
    unplanned: 1000,
  });
});
it("counts unassigned charges once, handles deficits and avoids an optimistic week on partial input", () => {
  const cf = make([row(null, -800000)]);
  expect(flexibleSpending(cf, [], "2026-05-09", "2026-05-09")).toMatchObject({
    remaining: -300000,
    week: 0,
    unknown: 800000,
  });
  expect(
    flexibleSpending({ ...cf, incompleteCount: 1 }, [], "2026-05-09", "2026-05-09"),
  ).toBeNull();
  expect(flexibleSpending(make([], 0), [], "2026-05-09", "2026-05-09")).toBeNull();
});
