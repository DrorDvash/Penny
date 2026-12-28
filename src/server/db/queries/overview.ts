import "server-only";

import { roundSums } from "@/lib/money";
import { getDb } from "../index";
import { ownerClause } from "@/server/lib/owner-scope";
import type { PeriodRange } from "@/lib/period";
import type { CostType, NeedType, OverviewCategoryRow, OverviewTotals } from "@/lib/types";

function excludeClause(column: string, accounts: string[]) {
  return accounts.length
    ? { sql: ` AND ${column} NOT IN (${accounts.map(() => "?").join(",")})`, params: accounts }
    : { sql: "", params: [] as string[] };
}

// Aggregate one household ledger for both the summary and the monthly chart.
function householdTotals(
  workspaceId: number,
  r: PeriodRange,
  excludeAccounts: string[],
  startDay?: number,
) {
  const excluded = excludeClause("t.account_number", excludeAccounts);
  const scope = ownerClause("t");
  const [month, shift] = monthOf(startDay ?? 1);
  return getDb()
    .prepare(
      `
     SELECT ${startDay ? month : "''"} as month,
       COALESCE(SUM(CASE WHEN t.kind='income' THEN t.minor ELSE 0 END),0) AS income,
       COALESCE(SUM(CASE WHEN t.kind='expense' THEN -t.minor ELSE 0 END),0) AS expenses
     FROM v_household_rows t WHERE t.workspace_id=? AND t.date >= ? AND t.date <= ?
     ${excluded.sql}${scope.sql} ${startDay ? "GROUP BY month" : ""}
  `,
    )
    .all(
      ...(startDay ? [shift] : []),
      workspaceId,
      r.from,
      r.to,
      ...excluded.params,
      ...scope.params,
    ) as { month: string; income: number; expenses: number }[];
}

export function getPeriodTotals(
  workspaceId: number,
  r: PeriodRange,
  excludeAccounts: string[] = [],
): OverviewTotals {
  const [{ income, expenses }] = householdTotals(workspaceId, r, excludeAccounts);
  const net = income - expenses;
  return {
    income: income / 100,
    expenses: expenses / 100,
    net: net / 100,
    savingsRate: income > 0 ? net / income : null,
  };
}

/** Groups a date into its budget month when months start on `startDay`. */
const monthOf = (startDay: number) =>
  [`substr(date(t.date, ?), 1, 7)`, `-${startDay - 1} days`] as const;

/** Income and expenses per YYYY-MM inside the range. */
export function getMonthlyFlow(
  workspaceId: number,
  r: PeriodRange,
  startDay = 1,
  excludeAccounts: string[] = [],
) {
  const rows = householdTotals(workspaceId, r, excludeAccounts, startDay).map(
    ({ month, income, expenses }) => ({ month, income: income / 100, expenses: expenses / 100 }),
  );
  const byMonth = new Map(rows.map((x) => [x.month, x]));
  return r.months.map((m) => byMonth.get(m) ?? { month: m, income: 0, expenses: 0 });
}

/** Expense split by 50/30/20 bucket and by fixed/variable/unplanned. Uncategorised spend is reported apart. */
export function getSpendingTypeSplit(
  workspaceId: number,
  r: PeriodRange,
  excludeAccounts: string[] = [],
) {
  const excluded = excludeClause("t.account_number", excludeAccounts);
  const rows = roundSums(
    getDb()
      .prepare(
        `SELECT c.need_type as needType, COALESCE(src.cost_type_override,c.cost_type) as costType, SUM(t.spend) as amount
       FROM v_spend_rows t JOIN transactions src ON src.id=t.transaction_id AND src.workspace_id=t.workspace_id
       LEFT JOIN categories c ON c.id = t.category_id AND c.workspace_id=t.workspace_id
       WHERE t.workspace_id = ? AND t.date >= ? AND t.date <= ?${excluded.sql}
       GROUP BY c.need_type, COALESCE(src.cost_type_override,c.cost_type)`,
      )
      .all(workspaceId, r.from, r.to, ...excluded.params) as {
      needType: NeedType | null;
      costType: CostType | null;
      amount: number;
    }[],
    "amount",
  );
  const byNeed: Record<NeedType, number> = { need: 0, want: 0, saving: 0 };
  const byCost: Record<CostType, number> = { fixed: 0, variable: 0, unplanned: 0 };
  let uncategorized = 0;
  let unassignedCost = 0;
  for (const x of rows) {
    if (x.needType) byNeed[x.needType] += x.amount;
    else uncategorized += x.amount;
    if (x.costType) byCost[x.costType] += x.amount;
    else unassignedCost += x.amount;
  }
  return { byNeed, byCost, uncategorized, unassignedCost };
}

/** Expense per top-level category (children rolled up), with a per-month breakdown and comparison totals. */
export function getCategoryRows(
  workspaceId: number,
  r: PeriodRange,
  previous: PeriodRange,
  lastYear: PeriodRange,
  startDay = 1,
  excludeAccounts: string[] = [],
): OverviewCategoryRow[] {
  const db = getDb();
  const [month, shift] = monthOf(startDay);
  const excluded = excludeClause("t.account_number", excludeAccounts);
  const sumBy = (from: string, to: string, byMonth: boolean) =>
    roundSums(
      db
        .prepare(
          `SELECT COALESCE(c.parent_id, c.id) as key${byMonth ? `, ${month} as month, c.need_type as needType` : ""},
           SUM(t.spend) as amount
         FROM v_spend_rows t JOIN categories c ON c.id = t.category_id AND c.workspace_id=t.workspace_id
         WHERE t.workspace_id = ? AND t.date >= ? AND t.date <= ?${excluded.sql}
         GROUP BY 1${byMonth ? ", month, needType" : ""}`,
        )
        .all(...(byMonth ? [shift] : []), workspaceId, from, to, ...excluded.params) as {
        key: number;
        month?: string;
        needType?: NeedType;
        amount: number;
      }[],
      "amount",
    );

  const current = sumBy(r.from, r.to, true);
  const prev = new Map(sumBy(previous.from, previous.to, false).map((x) => [x.key, x.amount]));
  const ly = new Map(sumBy(lastYear.from, lastYear.to, false).map((x) => [x.key, x.amount]));
  const cats = new Map(
    (
      db
        .prepare(
          "SELECT id, name, color, icon FROM categories WHERE workspace_id = ? AND kind = 'expense'",
        )
        .all(workspaceId) as { id: number; name: string; color: string; icon: string | null }[]
    ).map((c) => [c.id, c]),
  );

  const rows = new Map<number, OverviewCategoryRow>();
  for (const x of current) {
    const cat = cats.get(x.key);
    if (!cat) continue;
    const row = rows.get(x.key) ?? {
      categoryId: cat.id,
      name: cat.name,
      color: cat.color,
      icon: cat.icon,
      byNeed: {},
      spent: 0,
      monthly: Object.fromEntries(r.months.map((m) => [m, 0])),
      previous: prev.get(x.key) ?? 0,
      lastYear: ly.get(x.key) ?? 0,
    };
    row.spent += x.amount;
    if (x.month) row.monthly[x.month] = (row.monthly[x.month] ?? 0) + x.amount;
    if (x.needType) row.byNeed[x.needType] = (row.byNeed[x.needType] ?? 0) + x.amount;
    rows.set(x.key, row);
  }
  return [...rows.values()].sort((a, b) => b.spent - a.spent);
}
