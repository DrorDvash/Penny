import { it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithQuery } from "./helpers";
import { AccountForecastCard } from "@/components/insights/account-forecast-card";
import { EXTERNAL_BANK } from "@/lib/balance-forecast";
vi.mock("@/hooks/use-gentle", () => ({ useGentle: () => false }));
vi.mock("@/lib/api", () => ({
  getBalanceForecast: async () => {
    const date = "2026-01-01";
    const base = {
      points: [],
      lowest: { date, amount: 0 },
      shortfall: { amount: 0 },
      endBalance: 0,
    };
    return {
      accounts: {
        asOf: date,
        horizonEnd: date,
        accounts: [{ ...base, account: "bank", name: "Sample" }],
        total: { ...base, account: "total" },
        cardBanks: [
          { card: "a", cardName: "Card A", bank: "bank", inferred: true },
          { card: "b", cardName: "Card B", bank: EXTERNAL_BANK, inferred: false },
        ],
      },
    };
  },
}));
it("distinguishes a guessed account from a disconnected bank", async () => {
  renderWithQuery(<AccountForecastCard />);
  expect(await screen.findByText("ahead.externalHint")).toBeVisible();
  expect(screen.getByText("ahead.externalBank")).toBeVisible();
  expect(screen.getByText(/ahead.autoBank.*Sample/)).toBeVisible();
  expect(screen.queryByText(EXTERNAL_BANK)).toBeNull();
});
