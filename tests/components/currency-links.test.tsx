import { it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithQuery } from "./helpers";
import { CurrenciesList } from "@/components/settings/currencies-list";
vi.mock("@/lib/api", () => ({
  getSettings: async () => ({ baseCurrency: "ILS" }),
  getCurrencies: async () => ({
    currencies: [
      { currency: "USD", transactions: 1, assets: 0, rate: null },
      { currency: "EUR", transactions: 0, assets: 1, rate: null },
      { currency: "ILS", transactions: 2, assets: 0, rate: 1 },
    ],
  }),
}));
it("links currencies with purchases and skips assets-only entries", async () => {
  renderWithQuery(<CurrenciesList />);
  expect(await screen.findByRole("link", { name: /USD/ })).toHaveAttribute(
    "href",
    "/transactions?currency=USD&period=all",
  );
  expect(screen.getByRole("link", { name: /ILS/ })).toHaveAttribute(
    "href",
    "/transactions?currency=ILS&period=all",
  );
  expect(screen.getAllByRole("link")).toHaveLength(2);
});
