import { parseMoneyToMinor } from "./money-contract";
import { rowCurrency } from "./transaction-period";

export type TotalRow = {
  chargedAmount: number;
  chargedCurrency?: string | null;
  originalCurrency?: string | null;
  kind: string;
  isExcluded?: boolean | number;
  status?: string;
  businessSharePct?: number;
  allocations?: { categoryId: number; amount: number }[];
  allocationJson?: string;
};

// Match category_transactions: round the personal share of each allocation separately.
function personalMinor(row: TotalRow, ids?: Set<number>) {
  const share = BigInt(100 - (row.businessSharePct ?? 0));
  if (share < 0n || share > 100n) throw Error("Invalid share");
  const part = (minor: number) => {
    if (!Number.isSafeInteger(minor)) throw Error("Invalid amount");
    const n = BigInt(minor);
    return (((n < 0n ? -n : n) * share + 50n) / 100n) * (n < 0n ? -1n : 1n);
  };
  const parts: { categoryId: number; amountCents: number }[] = row.allocationJson
    ? JSON.parse(row.allocationJson)
    : (row.allocations ?? []).map((a) => ({
        categoryId: a.categoryId,
        amountCents: parseMoneyToMinor(String(a.amount)),
      }));
  if (row.kind !== "expense" || !parts.length)
    return part(parseMoneyToMinor(String(row.chargedAmount)));
  return parts.reduce(
    (sum, a) => (ids && !ids.has(a.categoryId) ? sum : sum - part(a.amountCents)),
    0n,
  );
}
// Sum signed household amounts without converting FX.
// Refunds offset expenses. Transfers, hidden rows and ambiguous units are disclosed separately.
export function transactionTotals(rows: Iterable<TotalRow>, categoryIds?: number[]) {
  const ids = categoryIds?.length ? new Set(categoryIds) : undefined;
  const units = new Map<string, { income: bigint; expense: bigint }>();
  let skipped = 0;
  let pending = 0;
  for (const row of rows) {
    const currency = rowCurrency(row);
    if (
      row.isExcluded ||
      (row.kind !== "income" && row.kind !== "expense") ||
      currency === "XXX" ||
      currency.length !== 3
    ) {
      skipped++;
      continue;
    }
    let minor: bigint;
    try {
      minor = personalMinor(row, ids);
    } catch {
      skipped++;
      continue;
    }
    const entry = units.get(currency) ?? { income: 0n, expense: 0n };
    entry[row.kind] += minor;
    units.set(currency, entry);
    if (row.status === "pending") pending++;
  }
  return {
    skipped,
    pending,
    amounts: Array.from(units, ([currency, { income, expense }]) => ({
      currency,
      income: String(income),
      expense: String(expense),
      net: String(income + expense),
    })).sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}
export type TransactionTotals = ReturnType<typeof transactionTotals>;
