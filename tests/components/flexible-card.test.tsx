import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { FlexibleCard } from "@/components/home/flexible-card";
import { renderWithQuery } from "./helpers";
const plan = {
  income: 1200000,
  fixed: 600000,
  savings: 100000,
  reserve: 50000,
  flexible: 250000,
  remaining: 200000,
  week: 100000,
  days: 14,
  due: false,
  unplanned: 10000,
  unknown: 0,
};
it("reveals deductions without repeating them and suppresses a weekly allowance for missing inputs", async () => {
  const user = userEvent.setup();
  const view = renderWithQuery(<FlexibleCard plan={plan} partial={false} />);
  expect(screen.getByText(/2,000/, { selector: "summary bdi" })).toBeVisible();
  expect(screen.getByText(/1,000/, { selector: "summary bdi" })).toBeVisible();
  await user.click(screen.getByText("home.simple.flexTitle"));
  expect(screen.getByText("home.simple.flexFixed")).toBeVisible();
  view.rerender(<FlexibleCard plan={plan} partial />);
  expect(screen.queryByText(/1,000/, { selector: "summary bdi" })).toBeNull();
  view.unmount();
  renderWithQuery(<FlexibleCard plan={null} partial />);
  expect(screen.getByText("home.simple.flexMissing")).toBeVisible();
  expect(screen.queryByText("home.simple.flexWeek")).toBeNull();
});
