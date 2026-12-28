import { it, expect, vi } from "vitest";
import { getDb } from "@/server/db";
import { createWorkspace } from "@/server/db/queries/workspaces";
import { GET } from "@/app/api/insights/route";
import { POST } from "@/app/api/insights/recurring/review/route";
import { viewerHiddenRows } from "@/server/lib/account-privacy";
vi.mock("@/server/lib/account-privacy", () => ({
  viewerExcludedAccounts: () => ({ hidden: [] }),
  viewerHiddenRows: vi.fn(() => []),
}));
vi.mock("@/server/lib/date-utils", async (original) => ({
  ...(await original<typeof import("@/server/lib/date-utils")>()),
  israelToday: () => "2026-03-05",
}));
it("scopes recurring decisions by detection, workspace and current visible rows", async () => {
  const db = getDb();
  const ws = createWorkspace("Recurring").id;
  const other = createWorkspace("Other").id;
  const run = db
    .prepare(
      "INSERT INTO sync_runs(workspace_id,provider,started_at,status,scrape_from_date) VALUES (?,'max','2026-01-01','completed','2026-01-01')",
    )
    .run(ws).lastInsertRowid;
  for (const [account, amount] of [
    ["A", -10],
    ["B", -10],
    ["A", -20],
  ])
    for (const month of ["01", "02", "03"]) {
      const date = "2026-" + month + "-02";
      db.prepare(
        `INSERT INTO transactions(workspace_id,account_number,date,processed_date,original_amount,original_currency,charged_amount,charged_currency,description,type,status,provider,sync_run_id,dedup_hash,kind)
VALUES(?,?,?,?,?,'ILS',?,'ILS','Sample Seller','normal','completed','max',?,?,'expense')`,
      ).run(ws, account, date, date, amount, amount, run, JSON.stringify([account, amount, date]));
    }
  const req = (workspace = ws, body?: unknown) =>
    new Request("http://localhost/api/insights" + (body ? "/recurring/review" : ""), {
      headers: { "x-workspace-id": String(workspace), "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
  const read = async () => (await GET(req())).json();
  const data = await read();
  expect(data.series).toHaveLength(3);
  const { reviewId, merchant } = data.series.find(
    (s: { account: string; expectedAmount: number }) =>
      s.account === "A" && s.expectedAmount === 10,
  );
  expect(reviewId).toBeGreaterThan(0);
  const act = (action: string, scope = ws) => POST(req(scope, { merchant, reviewId, action }));
  expect((await act("ignore", other)).status).toBe(404);
  vi.mocked(viewerHiddenRows).mockReturnValueOnce(["A"]);
  expect((await act("ignore")).status).toBe(404);
  expect((await act("keep")).status).toBe(200);
  expect((await read()).series.filter((s: { reviewAfter?: string }) => s.reviewAfter)).toHaveLength(
    1,
  );
  expect((await act("ignore")).status).toBe(200);
  const hidden = await read();
  expect(hidden.series).toHaveLength(2);
  expect(hidden.ignoredSeries).toMatchObject([{ reviewId }]);
  vi.mocked(viewerHiddenRows).mockReturnValueOnce(["A"]);
  expect((await read()).ignoredSeries).toHaveLength(0);
  expect((await act("restore")).status).toBe(200);
  expect((await read()).series).toHaveLength(3);
});
