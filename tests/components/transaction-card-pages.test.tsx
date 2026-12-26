import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { AccountDetail } from "@/components/accounts/account-detail";
import { TransactionsPage } from "@/components/transactions/transactions-page";
import { jsonResponse, renderWithQuery, stubFetch } from "./helpers";

vi.mock("@/components/layout/app-shell", () => ({ PageHeader: () => null }));
vi.mock("@/components/transactions/upcoming-charges", () => ({ UpcomingCharges: () => null }));
vi.mock("@/components/transactions/cash-wallet-card", () => ({ CashWalletCard: () => null }));
vi.mock("@/components/ai-not-connected-banner", () => ({ AINotConnectedBanner: () => null }));

const card = { id: 42, provider: "max", last4: "0023", currency: "ILS", nickname: "Travel" };
const row = {
  id: 1,
  accountNumber: "1001",
  date: "2026-01-05",
  kind: "expense",
  description: "Fixture purchase",
  chargedAmount: -10,
  chargedCurrency: "ILS",
  originalAmount: -10,
  originalCurrency: "ILS",
  status: "completed",
  provider: "max",
  card,
};

it("requests card details for the account and keeps rows without a card", async () => {
  const fetch = stubFetch((input) => {
    const url = String(input);
    if (url === "/api/assets")
      return jsonResponse({
        assets: [
          {
            id: 1,
            name: "Fixture",
            type: "cash",
            currency: "ILS",
            provider: "max",
            source: "bank",
            accountNumber: "1001",
            valueIls: 100,
          },
        ],
      });
    if (url.startsWith("/api/transactions?"))
      return jsonResponse({
        total: 2,
        transactions: [row, { ...row, id: 2, description: "Other purchase", card: null }],
      });
    return jsonResponse({});
  });
  renderWithQuery(<AccountDetail id={1} />);
  const list = within(await screen.findByRole("region", { name: "accountDetail.transactions" }));
  expect(await list.findByText("Travel")).toBeInTheDocument();
  expect(list.getByText("0023")).toHaveAttribute("dir", "ltr");
  expect(list.getByText("Other purchase")).toBeInTheDocument();
  const request = fetch.mock.calls.find(([url]) => String(url).startsWith("/api/transactions?"));
  const params = new URL(String(request?.[0]), "http://localhost").searchParams;
  expect(params.get("includeCards")).toBe("1");
  expect(params.get("account")).toBe("1001");
});

function mountTransactions({ unavailable = false } = {}) {
  const requests: URLSearchParams[] = [];
  const summaries: URLSearchParams[] = [];
  const writes: unknown[] = [];
  let current = card;
  stubFetch((input, init) => {
    const { pathname, searchParams } = new URL(String(input), "http://localhost");
    if (pathname === "/api/accounts/42" && init?.method === "PATCH") {
      writes.push(JSON.parse(String(init.body)));
      if (writes.length === 1) {
        current = { ...card, nickname: "Other edit" };
        return jsonResponse({ code: "conflict" }, 409);
      }
      return jsonResponse({ success: true });
    }
    if (pathname === "/api/transactions/summary") {
      summaries.push(searchParams);
      return jsonResponse({ income: { total: 0 }, expense: { total: 10 }, net: -10 });
    }
    if (pathname === "/api/transactions") {
      requests.push(searchParams);
      if (unavailable && searchParams.has("cardId"))
        return jsonResponse({ transactions: [], total: 0, cards: [] });
      return jsonResponse({
        transactions: [{ ...row, card: current }],
        total: 51,
        cards: [current],
        canEditCards: true,
      });
    }
    if (pathname === "/api/preferences") return jsonResponse({ value: null, revision: 0 });
    if (pathname === "/api/overview") return jsonResponse({ period: { months: [] }, monthly: [] });
    if (pathname === "/api/categories" || pathname === "/api/integrations") return jsonResponse([]);
    return jsonResponse({});
  });
  renderWithQuery(<TransactionsPage />);
  return { requests, summaries, writes };
}

it("resets the page for a card, keeps the summary unfiltered and lets users clear an unavailable card", async () => {
  const user = userEvent.setup();
  const { requests, summaries } = mountTransactions({ unavailable: true });
  await user.click(await screen.findByRole("button", { name: "transactions.next" }));
  await waitFor(() => expect(requests.at(-1)?.get("offset")).toBe("50"));
  await user.click(screen.getByRole("button", { name: "transactions.filters" }));
  const select = screen.getByRole("combobox", { name: "transactions.filterCard" });
  await user.selectOptions(select, "42");
  await screen.findByText("transactions.emptyWithFilters");
  expect(requests.at(-1)?.get("cardId")).toBe("42");
  expect(requests.at(-1)?.get("offset")).toBe("0");
  expect(summaries).toHaveLength(1);
  expect(summaries[0].has("cardId")).toBe(false);
  expect(screen.getByRole("combobox", { name: "transactions.filterCard" })).toHaveValue("42");
  await user.click(screen.getByRole("button", { name: "transactions.filterClear" }));
  await waitFor(() => expect(requests.at(-1)?.has("cardId")).toBe(false));
  expect(await screen.findByRole("combobox", { name: "transactions.filterCard" })).toHaveValue("");
});

it("keeps the draft on a conflict until the user loads the current nickname and retries", async () => {
  const user = userEvent.setup();
  const { writes } = mountTransactions();
  await user.click(await screen.findByRole("button", { name: "transactions.filters" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "transactions.filterCard" }), "42");
  await user.click(await screen.findByRole("button", { name: "transactions.cardNickname" }));
  const field = () => screen.getByRole("textbox", { name: "transactions.cardNickname" });
  await user.clear(field());
  await user.type(field(), "New name{Enter}");
  expect(await screen.findByText("transactions.cardNicknameConflict")).toBeInTheDocument();
  expect(field()).toHaveValue("New name");
  expect(screen.getByRole("button", { name: "common.save" })).toBeDisabled();
  expect(writes).toHaveLength(1);
  const reload = screen.getByRole("button", { name: "transactions.reloadNickname" });
  await waitFor(() => expect(reload).toBeEnabled());
  await user.click(reload);
  expect(field()).toHaveValue("Other edit");
  await user.clear(field());
  await user.type(field(), "Final name{Enter}");
  await waitFor(() =>
    expect(writes).toEqual([
      { nickname: "New name", previousNickname: "Travel" },
      { nickname: "Final name", previousNickname: "Other edit" },
    ]),
  );
});
