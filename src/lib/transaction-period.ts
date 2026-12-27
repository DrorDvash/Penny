import { minorToAmount, parseMoneyToMinor } from "./money-contract";
import { isISODate } from "@penny/core/dates";
import { getMonthRange } from "./formatters";

export type Period = "1" | "3" | "6" | "12" | "all" | "custom";
export type Dates = { from: string; to: string };
export function validSpan({ from, to }: Dates) {
  return isISODate(from) && isISODate(to) && from <= to;
}
export function transactionPeriod(end: Date, period: Period, dates: Dates) {
  if (period === "custom" && validSpan(dates)) return dates;
  if (period === "all") return { from: "", to: "" };
  const months = period === "custom" ? 1 : Number(period);
  return {
    from: getMonthRange(new Date(end.getFullYear(), end.getMonth() - months + 1, 1)).from,
    to: getMonthRange(end).to,
  };
}
export const unitAliases: Record<string, string> = { $: "USD", US$: "USD", "€": "EUR" };
export function rowCurrency(row: {
  chargedCurrency?: string | null;
  originalCurrency?: string | null;
}) {
  const clean = (s?: string | null) =>
    s?.replace(/^[\s\u200e\u200f]+|[\s\u200e\u200f]+$/gu, "").toUpperCase();
  const code = clean(row.chargedCurrency) || clean(row.originalCurrency) || "";
  if (Object.hasOwn(unitAliases, code)) return unitAliases[code];
  if (/^(?:ILS|NIS|₪|ש["״]?ח|שקל|שקלים)$/.test(code)) return "ILS";
  return /^[A-Z]{3,5}$/.test(code) ? code : "XXX";
}

export function shekelDayNet(
  rows: {
    chargedCurrency?: string | null;
    originalCurrency?: string | null;
    chargedAmount: number;
  }[],
) {
  if (rows.some((row) => rowCurrency(row) !== "ILS")) return null;
  try {
    return minorToAmount(
      rows.reduce((sum, row) => sum + parseMoneyToMinor(String(row.chargedAmount)), 0),
    );
  } catch {
    return null;
  }
}
