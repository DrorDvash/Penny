import { expect, it } from "vitest";
import { transactionTotals } from "@/lib/transaction-totals";

it("keeps billed currencies separate and reports incomplete totals", () => {
  const charge = {
    kind: "expense",
    chargedCurrency: "₪",
    originalCurrency: "USD",
    chargedAmount: -2.05,
  };
  expect(
    transactionTotals([
      charge,
      { ...charge, chargedCurrency: "USD", status: "pending" },
      { ...charge, chargedCurrency: "?" },
      { ...charge, chargedAmount: 1.001 },
    ]),
  ).toEqual({
    pending: 1,
    skipped: 2,
    amounts: [
      { currency: "ILS", income: "0", expense: "-205", net: "-205" },
      { currency: "USD", income: "0", expense: "-205", net: "-205" },
    ],
  });
});
