import { expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithQuery } from "./helpers";
import { fetchJSON } from "@/lib/api/core";
import { ConnectionCards } from "@/components/settings/connection-cards";
vi.mock("@/lib/api/core", () => ({
  fetchJSON: vi.fn(),
  jsonBody: (method: string, body: unknown) => ({ method, body }),
}));
it("groups cards by login, shows the impact and waits for explicit confirmation", async () => {
  const user = userEvent.setup();
  const card = {
    credentialId: 41,
    id: 17,
    revision: "v",
    last4: "0123",
    currency: "ILS",
    provider: "max",
    nickname: "0123 · Sample",
    ownerName: "Test",
    mode: "active",
    affected: 3,
    hidden: false,
  };
  const load = vi.mocked(fetchJSON).mockResolvedValue([card]);
  renderWithQuery(
    <ConnectionCards
      connections={[
        { label: "Login A", provider: "max", id: 41 },
        { label: "Login B", provider: "max", id: 42 },
      ]}
    />,
  );
  expect(load).not.toHaveBeenCalled();
  await user.click(screen.getByText("transactions.manageCards"));
  expect(await screen.findByText("Login A")).toBeVisible();
  expect(screen.queryByText("Login B")).toBeNull();
  const picker = screen.getByRole("combobox", { name: "0123 · Sample" });
  await user.selectOptions(picker, "paused");
  expect(screen.getByText("transactions.pausedHint")).toBeVisible();
  await user.click(screen.getByText("common.cancel"));
  expect(picker).toHaveValue("active");
  await user.selectOptions(picker, "excluded");
  expect(screen.getByText("transactions.excludedHint")).toBeVisible();
  expect(load).toHaveBeenCalledTimes(1);
  await user.click(screen.getByText("transactions.confirmCard"));
  expect(load).toHaveBeenNthCalledWith(2, "/api/connection-cards", {
    method: "PATCH",
    body: { credentialId: 41, id: 17, revision: "v", mode: "excluded" },
  });
});
