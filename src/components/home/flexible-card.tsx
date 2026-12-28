"use client";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown } from "lucide-react";
import { formatMoney } from "@/lib/money";
import type { flexibleSpending } from "@/lib/flexible-spending";

export function FlexibleCard({
  plan,
  partial,
}: {
  plan: ReturnType<typeof flexibleSpending>;
  partial: boolean;
}) {
  const t = useTranslations("home.simple");
  const locale = useLocale();
  const money = (minor: number) =>
    formatMoney(minor / 100, { locale, digits: minor % 100 === 0 ? 0 : 2 });
  const panel = "mt-4 rounded-3xl border border-border bg-card px-5 py-4";
  if (!plan)
    return (
      <div className={panel}>
        <p className="text-sm text-muted-foreground">{t("flexMissing")}</p>
      </div>
    );
  const warn = partial || plan.due;
  return (
    <details className={panel + " group"}>
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-center justify-between gap-2 text-sm font-semibold">
          <span>{t("flexTitle")}</span>
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 transition-transform group-open:rotate-180"
          />
        </span>
        <span className="mt-2 flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
          <bdi
            data-money
            className={"text-2xl font-bold " + (plan.remaining < 0 ? "text-expense" : "")}
          >
            {money(plan.remaining)}
          </bdi>
          {plan.remaining > 0 && !warn && (
            <span className="text-sm text-muted-foreground">
              {t("flexWeek", { days: Math.min(7, plan.days) })}{" "}
              <bdi className="font-semibold text-foreground" data-money>
                {money(plan.week)}
              </bdi>
            </span>
          )}
        </span>
        {warn && (
          <span className="mt-2 block text-footnote text-status-heads-up">
            {t(plan.due ? "flexDue" : "flexPartial")}
          </span>
        )}
      </summary>
      <dl className="mt-3 grid gap-2 border-t pt-3 text-sm">
        {(
          [
            ["flexIncome", plan.income],
            ["flexFixed", -plan.fixed],
            ["flexSavings", -plan.savings],
            ["flexReserve", -plan.reserve],
            ["flexSpent", -plan.flexible],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-2">
            <dt>{t(label)}</dt>
            <dd className="font-medium tabular-nums" data-money>
              <bdi>{money(value)}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {plan.unplanned !== 0 && (
        <p className="text-footnote text-muted-foreground">
          {t("flexUnplanned")} <bdi data-money>{money(plan.unplanned)}</bdi>
        </p>
      )}
      {plan.unknown !== 0 && (
        <p className="text-footnote text-muted-foreground">
          {t("flexUnknown")} <bdi data-money>{money(plan.unknown)}</bdi>
        </p>
      )}
      <p className="mt-3 text-footnote text-muted-foreground">
        {t("flexNote")}{" "}
        <Link className="underline" href="/budget">
          {t("flexBudget")}
        </Link>
      </p>
    </details>
  );
}
