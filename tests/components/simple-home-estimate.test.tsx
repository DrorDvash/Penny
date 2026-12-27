import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SimpleHomeHero } from "@/components/home/simple-home-hero";
import type { Cashflow } from "@/components/home/simple-home-lines";
import { renderWithQuery } from "./helpers";

vi.mock("@/components/home/hero-actions", () => ({ HeroActions: () => null }));
vi.mock("@/components/ui/month-nav", () => ({ MonthNav: () => null, MonthStrip: () => null }));

it.each([
  [0, 100, false],
  [0, 200, true],
  [-1, 200, false],
] as const)(
  "shows a remaining estimate for offset %i and expected %i only when useful",
  (offset, totalExpected, show) => {
    const cf = {
      income: { received: 175 },
      pendingCount: 1,
      otherCurrencyCount: 1,
      incompleteCount: 0,
      totalSpent: 100,
      totalExpected,
      forecast: 0,
    } as Cashflow;
    renderWithQuery(
      <SimpleHomeHero
        cf={cf}
        offset={offset}
        monthName="April"
        month="2026-04"
        max="2026-04"
        onMonthChange={vi.fn()}
        cash={undefined}
        run={null}
        review={0}
      />,
    );
    expect(Boolean(screen.queryByRole("progressbar"))).toBe(show);
    expect(screen.getByRole("status")).toHaveTextContent("home.simple.outsideTotals");
    if (!show) {
      expect(screen.getByText("home.simple.received")).toBeVisible();
      expect(screen.getByText(/175/)).toBeVisible();
      expect(screen.getByText("home.simple.spendingRing")).toBeVisible();
    }
  },
);
