import { parseMoneyToMinor } from "./money-contract";
import { rowCurrency } from "./transaction-period";

export type TotalRow = {
  chargedAmount: number;
  chargedCurrency?: string | null;
  originalCurrency?: string | null;
  kind: string;
  isExcluded?: boolean | number;
  status?: string;
};

// Sum the signed charges shown on rows, once per transaction, without converting FX.
// Refunds offset expenses. Transfers, hidden rows and ambiguous units are disclosed separately.
export function transactionTotals(rows: Iterable<TotalRow>) {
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
      minor = BigInt(parseMoneyToMinor(String(row.chargedAmount)));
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
