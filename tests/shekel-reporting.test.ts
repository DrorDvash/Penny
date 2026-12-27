import { expect, it } from "vitest";
import { getDb } from "@/server/db";
import {
  getTransactionsSummary,
  saveSyncTransactions,
  queryTransactions,
} from "@/server/db/queries/transactions";
import { createSyncRun } from "@/server/db/queries/sync-runs";
import { createWorkspace } from "@/server/db/queries/workspaces";
import { loadInsights } from "@/server/insights/data";

it("keeps Cal-style shekel symbols in summaries and pending bills across replay, including genuine twins", () => {
  const ws = createWorkspace("Synthetic currency").id;
  const cred = Number(
    getDb()
      .prepare(
        "INSERT INTO bank_credentials (workspace_id,provider,label,credentials_encrypted,iv,auth_tag) VALUES (?,'cal','Fixture',x'00',x'00',x'00')",
      )
      .run(ws).lastInsertRowid,
  );
  const purchase = (
    description: string,
    amount: number,
    originalCurrency: string,
    chargedCurrency?: string,
    status: "pending" | "completed" = "completed",
  ) => ({
    description,
    accountNumber: "fixture-8831",
    date: "2026-11-02",
    processedDate: "2026-11-15",
    originalCurrency,
    chargedCurrency,
    chargedAmount: amount,
    originalAmount: description === "Settled" ? -10 : amount,
    status,
    type: "normal" as const,
  });
  const batch = [
    purchase("Twin", -10, "₪", "₪"),
    purchase("Twin", -10, "₪", "₪"),
    purchase("Settled", -35, "USD", "₪"),
    purchase("Foreign", -50, "EUR", "EUR"),
    purchase("Waiting", -9, "₪", undefined, "pending"),
  ];
  const run = () =>
    saveSyncTransactions(ws, batch, "cal", cred, createSyncRun(ws, "cal", cred, "2026-11-01"), [
      "fixture-8831",
    ]);
  expect(run().added).toBe(5);
  expect(run().added).toBe(0);
  expect(queryTransactions(ws, {}).total).toBe(5);
  expect(queryTransactions(ws, { currency: "USD" }).total).toBe(1);
  expect(queryTransactions(ws, { currency: "ILS" }).total).toBe(3);
  expect(getTransactionsSummary(ws, "2026-11-01", "2026-11-30").expense).toMatchObject({
    count: 3,
    total: 55,
  });
  const insights = loadInsights(ws, "2026-11-04", 15);
  expect(insights.monthTotal).toBe(55);
  expect(insights.cards[0].posted["2026-11-15"]).toBe(64);
});
