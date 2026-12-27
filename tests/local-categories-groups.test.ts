import { batchUpdateCategories } from "@/server/db/queries/transactions";
import { applyRuleToPast, createRule, applyRulesToSyncRun } from "@/server/db/queries/rules";
import { expect, it } from "vitest";
import { getDb } from "@/server/db";
import { setAccountShare } from "@/server/db/queries/account-shares";
import { createWorkspace } from "@/server/db/queries/workspaces";
import { categorizeWithStats } from "@/server/sync/categorize-local";
import {
  applyMerchantGroup,
  forgetGroup,
  merchantPreview,
  undoMerchantGroup,
} from "@/server/db/queries/merchant-groups";
import { GET, POST } from "@/app/api/rules/merchants/route";
import { createUser, newSession } from "@/server/lib/user-access";

function setup() {
  const db = getDb();
  const ws = createWorkspace("Synthetic " + ++counter).id;
  const run = db
    .prepare(
      "INSERT INTO sync_runs(workspace_id,provider,started_at,status,scrape_from_date) VALUES (?,'max','2026-01-01','completed','2026-01-01')",
    )
    .run(ws).lastInsertRowid;
  function account(number: string) {
    return Number(
      db
        .prepare(
          "INSERT INTO accounts(workspace_id,provider,kind,number,label) VALUES(?,'max','card',?,'Synthetic')",
        )
        .run(ws, number).lastInsertRowid,
    );
  }
  const a = account("one-1234"),
    b = account("two-1234");
  function add(id = a, name = "Example Shop", kind = "expense") {
    const value = kind === "income" ? 10 : -10;
    return Number(
      db
        .prepare(
          `INSERT INTO transactions(workspace_id,account_id,account_number,date,processed_date,original_amount,original_currency,charged_amount,charged_currency,description,type,status,provider,sync_run_id,dedup_hash,kind,needs_review)
 VALUES(?,?,?,'2026-01-02','2026-01-02',?,'USD',?,'ILS',?,'normal','completed','max',?,?,?,1)`,
        )
        .run(
          ws,
          id,
          id === a ? "one-1234" : "two-1234",
          value,
          value,
          name,
          run,
          "synthetic-group-" + ++counter,
          kind,
        ).lastInsertRowid,
    );
  }
  const category = merchantPreview(ws).categories.find((c) => c.name === "Groceries")!.id;
  return { db, a, b, ws, category, add };
}
let counter = 0;

it("keeps identical charges, separates accounts and kinds, learns only exact matches", () => {
  const { db, a, b, ws, category, add } = setup();
  add();
  add();
  add(b);
  add(a, "Example Shop", "income");
  add(a, "העברה");
  const preview = merchantPreview(ws);
  expect(preview.groups.map((g) => g.count)).toEqual([2, 1, 1]);
  const revision = preview.groups[0].revision;
  expect(() =>
    applyMerchantGroup(
      ws,
      1,
      revision,
      preview.categories.find((c) => c.kind === "income")!.id,
      true,
    ),
  ).toThrow();
  const result = applyMerchantGroup(ws, 1, revision, category, true);
  expect(result.count).toBe(2);
  expect(() => applyMerchantGroup(ws, 1, revision, category, true)).toThrow();
  const next = add();
  add(a, "Example Shop Online");
  expect(categorizeWithStats(ws)).toMatchObject({ done: 1, sources: { memory: 1 } });
  expect(
    db.prepare("SELECT category_id,needs_review FROM transactions WHERE id=?").get(next),
  ).toEqual({ category_id: category, needs_review: 1 });
  expect(() => undoMerchantGroup(ws, 2, result.token)).toThrow();
  expect(undoMerchantGroup(ws, 1, result.token)).toEqual({ count: 2 });
  expect(() => undoMerchantGroup(ws, 1, result.token)).toThrow();
  expect(categorizeWithStats(ws).done).toBe(0);
  expect(merchantPreview(ws).groups[0].count).toBe(2);
  expect(
    db
      .prepare(
        "SELECT count(*) n FROM transactions WHERE workspace_id=? AND needs_review=1 AND original_currency='USD' AND charged_currency='ILS'",
      )
      .get(ws),
  ).toEqual({ n: 7 });
});

it("rechecks visibility, avoids excluded, private, split, pending, refunded and edited rows", () => {
  const { db, a, b, ws, category, add } = setup();
  for (const clause of [
    "deleted_at=datetime('now')",
    "is_excluded=1",
    "category_source='user'",
    "kind='transfer'",
    "flow_type='refund'",
    "status='pending'",
    "transfer_pair_id=99",
  ])
    db.prepare("UPDATE transactions SET " + clause + " WHERE id=?").run(add());
  db.prepare(
    "INSERT INTO transaction_allocations(transaction_id,position,category_id,amount_cents) VALUES(?,1,?,1000)",
  ).run(add(), category);
  add(b);
  setAccountShare(ws, b, "totals", "second");
  const id = add();
  const g = merchantPreview(ws).groups;
  expect(g.map((x) => x.count)).toEqual([1]);
  setAccountShare(ws, a, "private", "first");
  expect(merchantPreview(ws).groups).toEqual([]);
  expect(() => applyMerchantGroup(ws, 1, g[0].revision, category, false)).toThrow();
  setAccountShare(ws, a, "shared", "first");
  add();
  expect(() => applyMerchantGroup(ws, 1, g[0].revision, category, false)).toThrow();
  const result = applyMerchantGroup(ws, 1, merchantPreview(ws).groups[0].revision, category, false);
  setAccountShare(ws, a, "totals", "first");
  expect(() => undoMerchantGroup(ws, 1, result.token)).toThrow();
  setAccountShare(ws, a, "shared", "first");
  db.prepare("UPDATE transactions SET description='Changed' WHERE id=?").run(id);
  expect(() => undoMerchantGroup(ws, 1, result.token)).toThrow();
  expect(
    db
      .prepare("SELECT count(*) n FROM transactions WHERE workspace_id=? AND category_id=?")
      .get(ws, category),
  ).toEqual({ n: 2 });
});

it("enforces the rules page role and workspace on preview, apply and undo", async () => {
  const { ws, add, db, category } = setup();
  add();
  const other = setup();
  other.add();
  const admin = createUser("Owner", "owner-test", "synthetic-example-only", true);
  const member = createUser("Viewer", "viewer-test", "synthetic-example-only", false);
  db.prepare("INSERT INTO workspace_members(user_id,workspace_id,role) VALUES(?,?,'viewer')").run(
    member,
    ws,
  );
  const owner = "penny-user=" + newSession(admin),
    viewer = "penny-user=" + newSession(member);
  const request = (cookie: string, workspace: number, body?: object) =>
    new Request("http://localhost/api/rules/merchants", {
      headers: { cookie, "x-workspace-id": String(workspace) },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
  expect((await GET(request(viewer, ws))).status).toBe(403);
  const response = await GET(request(owner, ws));
  expect(response.status).toBe(200);
  const data = await response.json();
  const input = { revision: data.groups[0].revision, category, remember: false };
  expect((await POST(request(viewer, ws, input))).status).toBe(403);
  expect((await POST(request(owner, other.ws, input))).status).toBe(409);
  expect((await POST(request(owner, ws, { ...input, workspaceId: other.ws }))).status).toBe(400);
  const result = await POST(request(owner, ws, input));
  expect(result.status).toBe(200);
  const { token } = await result.json();
  expect((await POST(request(owner, other.ws, { token }))).status).toBe(409);
  expect((await POST(request(owner, ws, { token }))).status).toBe(200);
});

it("forgets a scoped choice without clearing its historical categories", () => {
  const { ws, category, add } = setup();
  add();
  applyMerchantGroup(ws, 1, merchantPreview(ws).groups[0].revision, category, true);
  const saved = merchantPreview(ws).learned;
  expect(saved).toHaveLength(1);
  forgetGroup(ws, saved[0].revision);
  expect(merchantPreview(ws).learned).toEqual([]);
  add();
  expect(categorizeWithStats(ws).done).toBe(0);
  expect(merchantPreview(ws).groups.map((g) => g.count)).toEqual([1]);
});

it("preserves split allocations even when the parent has no manual source after reconciliation", () => {
  const { ws, db, category, add, a } = setup();
  const id = add(a, "רב־קו");
  db.prepare(
    "INSERT INTO transaction_allocations(transaction_id,position,category_id,amount_cents) VALUES(?,1,?,1000)",
  ).run(id, category);
  expect(categorizeWithStats(ws).done).toBe(0);
  const rule = { field: "merchant", op: "equals", value: "רב־קו", categoryId: category } as const;
  createRule(ws, rule);
  const { run } = db.prepare("SELECT sync_run_id AS run FROM transactions WHERE id=?").get(id) as {
    run: number;
  };
  expect(applyRulesToSyncRun(ws, run)).toBe(0);
  expect(applyRuleToPast(ws, rule)).toBe(0);
  batchUpdateCategories(ws, [{ id, categoryId: category }]);
  expect(
    db.prepare("SELECT amount_cents FROM transaction_allocations WHERE transaction_id=?").all(id),
  ).toEqual([{ amount_cents: 1000 }]);
});
