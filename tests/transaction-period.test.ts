import { expect, it } from "vitest";
import { transactionPeriod, validSpan, rowCurrency } from "@/lib/transaction-period";

it("ends calendar presets on the chosen month and includes leap day", () => {
  const end = new Date("2024-02-15T12:00:00");
  const custom = { from: "2023-12-03", to: "2024-01-02" };
  expect(transactionPeriod(end, "3", custom)).toEqual({ from: "2023-12-01", to: "2024-02-29" });
  expect(transactionPeriod(end, "6", custom).from).toBe("2023-09-01");
  expect(transactionPeriod(end, "12", custom).from).toBe("2023-03-01");
  expect(transactionPeriod(end, "custom", custom)).toEqual(custom);
  expect(validSpan({ ...custom, to: "2024-02-30" })).toBe(false);
  expect(validSpan({ ...custom, to: "2022-02-28" })).toBe(false);
  expect(rowCurrency({ chargedCurrency: "₪", originalCurrency: "USD" })).toBe("ILS");
  expect(rowCurrency({ chargedCurrency: "eur", originalCurrency: "USD" })).toBe("EUR");
});
