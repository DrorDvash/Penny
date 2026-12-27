import { it, vi, expect } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithQuery } from "./helpers";
import { MerchantGroups, merchantEntry, GroupList } from "@/components/rules/merchant-groups";
import { fetchJSON } from "@/lib/api/core";

vi.mock("@/lib/api/core", () => ({
  fetchJSON: vi.fn(),
  jsonBody: (method: string, body: unknown) => ({ method, body }),
}));
it("requires selection and confirmation, defaults to all accounts and future learning and undo", async () => {
  const user = userEvent.setup();
  const data = {
    categories: [
      { id: 1, kind: "expense", name: "Test category" },
      { id: 2, kind: "income", name: "Income only" },
    ],
    version: "version",
    others: [],
    learned: [],
    groups: [
      {
        description: "ספק Test",
        kind: "expense",
        revision: "one",
        count: 4,
        automatic: 0,
        sourceId: "abc",
        rank: 0,
        identity: "merchant",
        label: "Example",
        first: "2025-01-01",
        last: "2026-01-01",
      },
    ],
  };
  const load = vi
    .mocked(fetchJSON)
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ count: 4, token: "token" })
    .mockResolvedValueOnce({ ...data, groups: [] })
    .mockResolvedValueOnce({ count: 4 })
    .mockResolvedValueOnce(data);
  renderWithQuery(<MerchantGroups />);
  expect(load).not.toHaveBeenCalled();
  await user.click(screen.getByText("rules.groupOpen"));
  await user.click(await screen.findByText("ספק Test"));
  expect(screen.queryByText("Income only")).toBeNull();
  expect(screen.getByText("rules.groupApply")).toBeDisabled();
  expect(screen.getByLabelText("rules.groupRemember")).toBeChecked();
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByLabelText("rules.groupMatch")).not.toBeVisible();
  expect(screen.getByLabelText("rules.groupScope")).not.toBeVisible();
  await user.click(screen.getByText("rules.groupPreview"));
  expect(screen.getByText("Example")).toBeVisible();
  await user.click(screen.getByText("rules.groupPreview"));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByText("ספק Test"));
  await user.click(screen.getByText("rules.groupChange"));
  expect(screen.getByLabelText("rules.groupAuto")).not.toBeChecked();
  expect(screen.getByLabelText("rules.groupPast")).toBeChecked();
  expect(screen.getByLabelText("rules.groupScope")).toHaveValue("all");
  expect(screen.getByLabelText("rules.groupMatch")).toHaveValue("merchant");
  await user.selectOptions(screen.getByLabelText("rules.setCategory"), "1");
  await user.selectOptions(screen.getByLabelText("rules.groupScope"), "selected");
  await user.click(screen.getByLabelText("Example"));
  expect(screen.getByText("rules.groupSave")).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("rules.groupScope"), "all");
  await user.click(screen.getByLabelText("rules.groupAuto"));
  await user.click(screen.getByText("rules.groupChange"));
  expect(screen.getByText("rules.groupReplace")).toBeVisible();
  await user.click(screen.getByText("rules.groupChange"));
  await user.click(screen.getByLabelText("rules.groupAuto"));
  await user.click(screen.getByText("rules.groupChange"));
  expect(load).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText("rules.groupApply"));
  expect(load).toHaveBeenNthCalledWith(2, "/api/rules/merchants", {
    method: "POST",
    body: {
      revision: "one",
      category: 1,
      remember: true,
      selection: expect.objectContaining({
        scope: "all",
        mode: "merchant",
        past: true,
        automatic: false,
        version: "version",
      }),
    },
  });
  await user.click(await screen.findByText("rules.groupUndo"));
  expect(load).toHaveBeenNthCalledWith(4, "/api/rules/merchants", {
    method: "POST",
    body: { token: "token" },
  });
  expect(await screen.findByText("ספק Test")).toBeInTheDocument();
});

it("can learn from a transaction without recategorizing older purchases", async () => {
  const user = userEvent.setup();
  const load = vi
    .mocked(fetchJSON)
    .mockReset()
    .mockResolvedValueOnce({
      categories: [{ id: 1, kind: "expense", name: "Coffee" }],
      version: "v",
      others: [],
      learned: [],
      groups: [
        {
          picked: true,
          description: "Sample",
          kind: "expense",
          revision: "r",
          count: 3,
          automatic: 0,
          sourceId: "s",
          rank: 0,
          identity: "m",
          label: "Test",
          first: "2025-01-01",
          last: "2026-01-01",
        },
      ],
    })
    .mockResolvedValueOnce({ token: "saved", count: 1 });
  const saved = vi.fn();
  const entry = await merchantEntry(42, 1);
  renderWithQuery(<GroupList inline={{ entry: entry!, saved, close: vi.fn(), failed: vi.fn() }} />);
  expect(screen.getByLabelText("rules.groupAlso")).not.toBeChecked();
  await user.click(screen.getByText("rules.groupApply"));
  expect(load).toHaveBeenLastCalledWith("/api/rules/merchants", {
    method: "POST",
    body: expect.objectContaining({
      category: 1,
      remember: true,
      selection: expect.objectContaining({ transactionId: 42, past: false, automatic: false }),
    }),
  });
  expect(saved).toHaveBeenCalledWith("saved");
});

it("does not offer broad credit memory and submits explicit amount and memo conditions", async () => {
  const user = userEvent.setup();
  const load = vi
    .mocked(fetchJSON)
    .mockReset()
    .mockResolvedValueOnce({
      version: "r",
      others: [],
      learned: [],
      categories: [{ id: 2, name: "Rent", kind: "income" }],
      groups: [
        {
          picked: true,
          sensitive: true,
          sameMemo: true,
          sameAmount: true,
          description: "Credit transfer",
          kind: "income",
          revision: "g",
          sourceId: "a",
          identity: "m",
          rank: 0,
          label: "Sample",
          count: 0,
          automatic: 0,
        },
      ],
    })
    .mockResolvedValueOnce({ token: "saved", count: 1 });
  const entry = await merchantEntry(42, 2);
  renderWithQuery(
    <GroupList inline={{ entry: entry!, saved: vi.fn(), close: vi.fn(), failed: vi.fn() }} />,
  );
  const remember = screen.getByLabelText("rules.groupRemember");
  expect(remember).not.toBeChecked();
  expect(remember).toBeDisabled();
  await user.click(screen.getByLabelText("rules.sameMemo"));
  await user.click(screen.getByLabelText("rules.sameAmount"));
  await user.click(remember);
  await user.click(screen.getByText("rules.groupApply"));
  expect(load).toHaveBeenLastCalledWith(
    "/api/rules/merchants",
    expect.objectContaining({
      body: expect.objectContaining({
        remember: true,
        selection: expect.objectContaining({ matchAmount: true, matchMemo: true }),
      }),
    }),
  );
});
