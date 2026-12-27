import { expect, it } from "vitest";
import { cardDisplayName } from "@/lib/card-display";

it.each([
  ["0123 · Sample", "Sample"],
  ["דוגמה • 0123", "דוגמה"],
  ["0123", ""],
  ["10123", "10123"],
  ["Travel 1234", "Travel 1234"],
  ["Sample", "Sample"],
])("renders a nickname without duplicating the separate suffix in %s", (nickname, expected) => {
  expect(cardDisplayName({ nickname, last4: "0123" })).toBe(expected);
});
