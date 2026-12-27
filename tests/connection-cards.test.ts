import { it, expect, beforeAll } from "vitest";
import { getDb } from "@/server/db";
import { createWorkspace } from "@/server/db/queries/workspaces";
import { createSyncRun } from "@/server/db/queries/sync-runs";
import {
  getCurrencyUsage,
  getTransactionsSummary,
  saveSyncTransactions,
  queryTransactions,
} from "@/server/db/queries/transactions";
import { createUser, newSession } from "@/server/lib/user-access";
import { GET, PATCH } from "@/app/api/connection-cards/route";
import { setAccountShare } from "@/server/db/queries/account-shares";
import { setTransactionExcluded } from "@/server/db/queries/excluded-merchants";
import type { connectionCards } from "@/server/db/queries/connection-cards";
type Card = ReturnType<typeof connectionCards>[number];
let ws: number, cred: number, admin: string, viewer: string;
const db = getDb();
const a = "fixture-a-1234",
  b = "fixture-b-1234";
const row = (
  accountNumber: string,
  description: string,
  status: "completed" | "pending" = "completed",
) => ({
  accountNumber,
  description,
  status,
  type: "normal" as const,
  date: "2026-01-01T00:00:00.000Z",
  processedDate: "2026-01-02T00:00:00.000Z",
  originalAmount: -19,
  originalCurrency: "ILS",
  chargedAmount: -19,
});
function sync(rows: ReturnType<typeof row>[], accounts = [a, b]) {
  const run = createSyncRun(ws, "max", cred, "2026-01-01");
  return saveSyncTransactions(ws, rows, "max", cred, run, accounts);
}
function request(cookie = admin, body?: unknown, workspace = ws) {
  return new Request("http://localhost/api/connection-cards", {
    method: body ? "PATCH" : "GET",
    headers: { cookie, "x-workspace-id": String(workspace), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function cards() {
  const result = await GET(request());
  expect(result.status).toBe(200);
  return (await result.json()) as Card[];
}
function update(
  { id, credentialId, revision }: Card,
  mode: Card["mode"],
  cookie = admin,
  workspace = ws,
) {
  return PATCH(request(cookie, { id, credentialId, revision, mode }, workspace));
}
beforeAll(() => {
  ws = createWorkspace("Sample").id;
  cred = Number(
    db
      .prepare(
        "INSERT INTO bank_credentials (workspace_id,provider,label,credentials_encrypted,iv,auth_tag) VALUES (?,'max','Example',x'00',x'00',x'00')",
      )
      .run(ws).lastInsertRowid,
  );
  admin = "penny-user=" + newSession(createUser("Admin", "card-admin", "synthetic-secret", true));
  const user = createUser("Reader", "card-reader", "synthetic-secret", false);
  db.prepare("INSERT INTO workspace_members(user_id,workspace_id,role) VALUES(?,?,'viewer')").run(
    user,
    ws,
  );
  viewer = "penny-user=" + newSession(user);
  sync([row(a, "Manual"), row(a, "First"), row(b, "Second")]);
});
it("isolates twins, preserves manual exclusions, suppresses new imports and pending pruning only for the paused card", async () => {
  const rows = () => queryTransactions(ws, {}).transactions;
  const hidden = () => queryTransactions(ws, { hiddenOnly: true }).transactions;
  const totals = () => getTransactionsSummary(ws, "2026-01-01", "2026-01-31").expense.total;
  const usage = () => getCurrencyUsage(ws).find((r) => r.currency === "ILS")?.transactions;
  expect(totals()).toBe(57);
  const manual = rows().find((r) => r.description === "Manual")!;
  setTransactionExcluded(ws, manual.id, true);
  const [first, second] = await cards();
  expect(first.last4).toBe("1234");
  expect(JSON.stringify(first)).not.toContain("fixture");
  expect(first.id).not.toBe(second.id);
  expect((await update(first, "excluded")).status).toBe(200);
  expect((await update(first, "active")).status).toBe(409);
  expect(rows().map((r) => r.description)).toEqual(["Second"]);
  expect(hidden()).toHaveLength(2);
  expect(totals()).toBe(19);
  expect(usage()).toBe(1);
  setTransactionExcluded(ws, manual.id, false);
  expect(hidden()).toHaveLength(2);
  setTransactionExcluded(ws, manual.id, true);
  const batch = [row(a, "Third", "pending"), row(b, "Fourth")];
  expect(sync(batch).added).toBe(2);
  expect(sync(batch).added).toBe(0);
  expect(hidden()).toHaveLength(3);
  expect((await update((await cards())[0], "paused")).status).toBe(200);
  expect(sync([row(a, "Ignored"), row(b, "Fifth")])).toMatchObject({ added: 1, prunedPending: 0 });
  expect(hidden()).toHaveLength(3);
  expect((await update((await cards())[0], "active")).status).toBe(200);
  expect(hidden().map((r) => r.id)).toEqual([manual.id]);
  expect(totals()).toBe(76);
  expect(usage()).toBe(6);
  expect(sync([row(a, "Third"), row(a, "Ignored")]).added).toBe(1);
  expect(rows().filter((r) => r.description === "Third")).toHaveLength(1);
  expect(rows().filter((r) => r.description === "Ignored")).toHaveLength(1);
});
it("checks roles, workspace, changed inventory and withdrawals inside the write", async () => {
  const first = (await cards())[0];
  expect((await GET(request(viewer))).status).toBe(403);
  expect((await update(first, "paused", viewer)).status).toBe(403);
  expect((await update(first, "paused", admin, createWorkspace("Elsewhere").id)).status).toBe(409);
  sync([row(a, "New")]);
  expect((await update(first, "paused")).status).toBe(409);
  const next = (await cards())[0];
  setAccountShare(ws, next.id, "totals", "other");
  expect((await cards()).length).toBe(1);
  expect((await update(next, "paused")).status).toBe(409);
  db.prepare("UPDATE bank_credentials SET credential_visibility='private' WHERE id=?").run(cred);
  expect(await cards()).toEqual([]);
});
