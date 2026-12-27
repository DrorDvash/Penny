import { GroupsTable } from "@/components/transactions/groups-table";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { TrackersView } from "@/components/planning/trackers-view";
import { renderWithQuery, jsonResponse, stubFetch } from "./helpers";

function mount(dimension?: string) {
  const requests: URLSearchParams[] = [];
  const drafts: unknown[] = [];
  const tracker = {
    id: "sample",
    name: "Fixture",
    from: "2023-12-25",
    to: "2024-01-11",
    dimension,
    target: "Test",
    categoryIds: [],
    limit: 200,
  };
  stubFetch((input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/preferences") {
      if (init?.method === "PUT") drafts.push(JSON.parse(String(init.body)).value);
      return jsonResponse({ value: dimension ? [tracker] : [], revision: 1 });
    }
    if (url.pathname === "/api/trackers/spend") {
      requests.push(url.searchParams);
      return jsonResponse({ spent: 124 });
    }
    if (url.pathname === "/api/summary") return jsonResponse({ categoriesWithData: [] });
    return jsonResponse([]);
  });
  renderWithQuery(<TrackersView />);
  return { drafts, requests };
}

it.each(["tag", "account", "payee"])(
  "shows past %s spending without requiring a category",
  async (dimension) => {
    const { requests } = mount(dimension);
    await screen.findByText("trackers.ended");
    await waitFor(() =>
      expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62"),
    );
    expect(Object.fromEntries(requests[0])).toEqual({
      from: "2023-12-25",
      to: "2024-01-11",
      target: "Test",
      dimension,
    });
    expect(screen.getByText("25/12/2023 – 11/01/2024")).toHaveAttribute("dir", "ltr");
  },
);

it("edits an Israeli range by segment and sends valid inclusive ISO dates", async () => {
  const { drafts } = mount();
  const user = userEvent.setup();
  await user.click(await screen.findByText("trackers.new"));
  await user.type(screen.getByLabelText("trackers.name"), "Fixture");
  await user.selectOptions(screen.getByLabelText("trackers.dimension"), "tag");
  await user.type(screen.getByLabelText("trackers.target"), "Test");
  await user.type(screen.getByLabelText("trackers.limit"), "200");
  const from = screen.getByLabelText("trackers.from") as HTMLInputElement;
  const to = screen.getByLabelText("trackers.to");
  const save = screen.getByText("trackers.save");
  expect(from).toHaveAttribute("placeholder", "DD/MM/YYYY");
  fireEvent.change(from, { target: { value: "29/02/2023" } });
  fireEvent.change(to, { target: { value: "29/02/2024" } });
  expect(save).toBeDisabled();
  fireEvent.change(from, { target: { value: "29/12/2024" } });
  expect(save).toBeDisabled();
  from.focus();
  from.setSelectionRange(3, 5);
  await user.keyboard("02");
  expect(from).toHaveValue("29/02/2024");
  expect(save).toBeEnabled();
  await user.click(save);
  await waitFor(() =>
    expect(drafts).toEqual([
      [
        expect.objectContaining({
          from: "2024-02-29",
          to: "2024-02-29",
          dimension: "tag",
          target: "Test",
        }),
      ],
    ]),
  );
});

it("opens a tag tracker on that tag and its entire range", async () => {
  mount("tag");
  const link = await screen.findByRole("link");
  const url = new URL(link.getAttribute("href")!, "http://localhost");
  expect(url.pathname).toBe("/transactions");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    tag: "Test",
    from: "2023-12-25",
    to: "2024-01-11",
  });
});

it("opens an event across all months and preserves punctuation in its tag", async () => {
  const tag = "Trip & events";
  stubFetch(() =>
    jsonResponse({ tags: [{ tag, count: 2, total: 54, from: "2023-01-01", to: "2024-02-01" }] }),
  );
  renderWithQuery(<GroupsTable />);
  const link = await screen.findByRole("link");
  const url = new URL(link.getAttribute("href")!, "http://localhost");
  expect(url.pathname).toBe("/transactions");
  expect(Object.fromEntries(url.searchParams)).toEqual({ tag, period: "all" });
});
