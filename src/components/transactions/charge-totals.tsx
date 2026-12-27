import { useLocale, useTranslations } from "next-intl";
import type { TransactionTotals } from "@/lib/transaction-totals";

function amount(minor: string, currency: string, locale: string) {
  const digits = minor.replace(/^-/, "").padStart(3, "0");
  const decimal = (minor.startsWith("-") ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: currency === "ILS" ? "narrowSymbol" : "code",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
  }).format(decimal as `${number}`);
}

function amountTone(key: "income" | "expense" | "net", minor: string) {
  if (key === "expense" || minor === "0") return "";
  return minor.startsWith("-") ? "text-expense" : "text-status-on-track";
}

export function ChargeTotals({
  totals,
  selected = false,
}: {
  totals: TransactionTotals;
  selected?: boolean;
}) {
  const t = useTranslations("transactions");
  const locale = useLocale();
  return (
    <div
      className="ms-auto flex max-w-full flex-col gap-1 text-xs sm:text-sm"
      role="group"
      aria-label={selected ? t("selectionTotals") : t("filterTotals")}
    >
      {totals.amounts.map((unit) => (
        <dl key={unit.currency} className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
          {(["income", "expense", "net"] as const).map((key) => (
            <div key={key}>
              <dt className="text-footnote text-muted-foreground">
                {key === "net" ? t("sumNet") : key === "income" ? t("sumIncome") : t("sumExpenses")}
              </dt>
              <dd className={`font-semibold ${amountTone(key, unit[key])}`} data-money>
                <bdi dir="ltr">{amount(unit[key], unit.currency, locale)}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      ))}
      {totals.pending > 0 && <small>{t("includedPending", { count: totals.pending })}</small>}
      {totals.skipped > 0 && <small>{t("omittedRows", { count: totals.skipped })}</small>}
    </div>
  );
}
