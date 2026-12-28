import { daysBetween } from "./dates";
import { monthsUntil, type PeriodicExpense } from "./periodic";
import { parseMoneyToMinor } from "./money-contract";
import type { buildCashflow } from "./simple-cashflow";

const cents = (n: number) => parseMoneyToMinor(String(n));

// All returned amounts are agorot. This is a plan for the open month, never a bank balance.
export function flexibleSpending(
  cf: ReturnType<typeof buildCashflow>,
  items: PeriodicExpense[],
  today: string,
  end: string,
) {
  const days = daysBetween(today, end) + 1;
  const income = Math.max(cents(cf.income.received), cents(cf.income.expected));
  if (days < 1 || cf.incompleteCount || income <= 0) return null;
  const { fixedDueMinor, savingDueMinor, unplannedMinor, unknownMinor } = cf.commitments;
  const paid = cents(cf.fixed.spent);
  const deposited = cents(cf.savings.spent);
  const fixed = paid + fixedDueMinor;
  const savings = deposited + savingDueMinor;
  // Tracked categories are already included in spending. Refunds reduce it.
  const flexible = cents(cf.totalSpent) - paid - deposited;
  let reserve = 0;
  let due = false;
  for (const item of items) {
    const left = Math.max(0, cents(item.amount) - cents(item.savedSoFar));
    if (!left) continue;
    // Due items have no payment linkage. Ask for review instead of counting a paid bill twice.
    if (item.nextDue <= today.slice(0, 7)) {
      due = true;
      continue;
    }
    const months = BigInt(monthsUntil(today, item.nextDue));
    reserve += Number((BigInt(left) + months - 1n) / months);
  }
  const remaining = income - fixed - savings - flexible - reserve;
  const week = Number((BigInt(Math.max(0, remaining)) * BigInt(Math.min(days, 7))) / BigInt(days));
  return {
    income,
    fixed,
    savings,
    flexible,
    reserve,
    remaining,
    week,
    days,
    due,
    unplanned: unplannedMinor,
    unknown: unknownMinor,
  };
}
