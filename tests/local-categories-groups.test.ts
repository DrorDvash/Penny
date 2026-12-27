import { batchUpdateCategories } from "@/server/db/queries/transactions";
import { applyRuleToPast, createRule, applyRulesToSyncRun } from "@/server/db/queries/rules";
import { type Selection, selectionPlan } from "@/lib/merchant-selection";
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
function selection(ws: number, delta: Partial<Selection> = {}): Selection {
  return {
    version: merchantPreview(ws).version,
    mode: "merchant",
    scope: "all",
    text: "",
    sources: [],
    past: true,
    automatic: false,
    ...delta,
  };
}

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
  const input = {
    revision: data.groups[0].revision,
    category,
    remember: false,
    selection: selection(ws),
  };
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

it("applies recognized variants across accounts, with a stronger card exception on replay", () => {
  const { ws, db, a, b, add, category } = setup();
  const x = add(a, "דוגמה סניף 12"),
    y = add(b, "דוגמה סניף 23");
  const view = merchantPreview(ws);
  const alt = view.categories.find((c) => c.name === "Restaurants")!.id;
  const g = view.groups.find((r) => r.description.endsWith("23"))!;
  const card = selection(ws, { scope: "current", past: false });
  const future = applyMerchantGroup(ws, 1, g.revision, alt, true, card);
  expect(future.count).toBe(0);
  const all = merchantPreview(ws).groups;
  const plan = selectionPlan(all, all[0], selection(ws));
  expect(plan.count).toBe(1);
  expect(plan.protectedCount).toBe(1);
  const general = applyMerchantGroup(ws, 1, all[0].revision, category, true, selection(ws));
  expect(general.count).toBe(1);
  const nextA = add(a, "דוגמה סניף 34"),
    nextB = add(b, "דוגמה סניף 45");
  const read = (id: number) =>
    db.prepare("SELECT category_id AS category FROM transactions WHERE id=?").get(id);
  expect(categorizeWithStats(ws).sources.memory).toBe(2);
  expect([x, y, nextA, nextB].map(read)).toEqual([
    { category },
    { category: null },
    { category },
    { category: alt },
  ]);
  expect(categorizeWithStats(ws).done).toBe(0);
  expect(undoMerchantGroup(ws, 1, general.token).count).toBe(1);
  expect(read(x)).toEqual({ category: null });
  expect(undoMerchantGroup(ws, 1, future.token).count).toBe(0);
  expect(merchantPreview(ws).learned).toEqual([]);
});

it("allows selected accounts, exact or literal contains, restoring automated categories only", () => {
  const { ws, db, a, b, add, category } = setup();
  const c = Number(
    db
      .prepare(
        "INSERT INTO accounts(workspace_id,provider,kind,number,label) VALUES(?,'max','card','three-5555','Third')",
      )
      .run(ws).lastInsertRowid,
  );
  const x = add(a, "Demo+ North"),
    y = add(b, "DEMO+ South"),
    z = add(c, "Demo+ North");
  const manual = add(a, "Demo+ North"),
    other = add(a, "Demoooo North"),
    auto = add(b, "Demo+ South");
  const prev = merchantPreview(ws).categories.find((c) => c.name === "Restaurants")!.id;
  db.prepare(
    "UPDATE transactions SET category_id=?,category_source='user',category_origin='user' WHERE id=?",
  ).run(prev, manual);
  db.prepare(
    "UPDATE transactions SET category_id=?,category_source='ai',category_origin='dictionary',category_confidence=0.8 WHERE id=?",
  ).run(prev, auto);
  const view = merchantPreview(ws),
    groups = [...view.groups, ...view.others];
  const anchor = groups.find((g) => g.description === "Demo+ North" && !g.label.includes("5555"))!;
  const second = groups.find((g) => g.description === "DEMO+ South")!;
  expect(selectionPlan(groups, anchor, selection(ws, { mode: "exact" })).count).toBe(2);
  const opts = selection(ws, {
    scope: "selected",
    sources: [anchor.sourceId, second.sourceId],
    mode: "contains",
    text: "demo+",
  });
  expect(selectionPlan(groups, anchor, opts).count).toBe(2);
  expect(() =>
    applyMerchantGroup(ws, 1, anchor.revision, category, true, { ...opts, sources: [] }),
  ).toThrow();
  expect(() =>
    applyMerchantGroup(ws, 1, anchor.revision, category, true, { ...opts, text: "  " }),
  ).toThrow();
  const change = applyMerchantGroup(ws, 1, anchor.revision, category, true, {
    ...opts,
    automatic: true,
  });
  expect(change.count).toBe(3);
  const read = (id: number) =>
    (
      db.prepare("SELECT category_id AS category FROM transactions WHERE id=?").get(id) as {
        category: number | null;
      }
    ).category;
  expect([x, y, z, manual, other, auto].map(read)).toEqual([
    category,
    category,
    null,
    prev,
    null,
    category,
  ]);
  expect(merchantPreview(ws).learned).toHaveLength(2);
  expect(undoMerchantGroup(ws, 1, change.token).count).toBe(3);
  expect([x, y, z, manual, other, auto].map(read)).toEqual([null, null, null, prev, null, prev]);
  expect(merchantPreview(ws).learned).toHaveLength(0);
  expect(
    db.prepare("SELECT category_origin,category_confidence FROM transactions WHERE id=?").get(auto),
  ).toEqual({ category_origin: "dictionary", category_confidence: 0.8 });
});

it("rejects a stale all-account preview and never grants a private account the saved choice", () => {
  const { ws, a, b, add, category } = setup();
  add(a);
  add(b);
  const rev = merchantPreview(ws).groups[0].revision;
  const stale = selection(ws);
  setAccountShare(ws, b, "private", "other");
  expect(() => applyMerchantGroup(ws, 1, rev, category, true, stale)).toThrow();
  expect(
    applyMerchantGroup(ws, 1, merchantPreview(ws).groups[0].revision, category, true, selection(ws))
      .count,
  ).toBe(1);
  add(a);
  add(b);
  expect(categorizeWithStats(ws).sources.memory).toBe(1);
});

it("classifies a picked transaction once, keeps other manual decisions, supports past and future independently", () => {
  for (const past of [false, true])
    for (const remember of [false, true]) {
      const { ws, db, a, b, add, category } = setup();
      const selected = add(a),
        same = add(a),
        other = add(b),
        manual = add(b);
      const alt = merchantPreview(ws).categories.find((c) => c.name === "Restaurants")!.id;
      db.prepare(
        "UPDATE transactions SET category_id=?,category_source='user',category_origin='user' WHERE id IN (?,?)",
      ).run(alt, selected, manual);
      const view = merchantPreview(ws, selected);
      const group = view.groups.find((g) => g.picked)!;
      const opts = selection(ws, { version: view.version, transactionId: selected, past });
      expect(() =>
        applyMerchantGroup(ws, 1, group.revision, category, remember, {
          ...opts,
          transactionId: same,
        }),
      ).toThrow();
      const result = applyMerchantGroup(ws, 1, group.revision, category, remember, opts);
      expect(result.count).toBe(past ? 3 : 1);
      const next = add(b);
      categorizeWithStats(ws);
      const read = (id: number) =>
        (
          db.prepare("SELECT category_id as c FROM transactions WHERE id=?").get(id) as {
            c: number | null;
          }
        ).c;
      expect([selected, same, other, manual, next].map(read)).toEqual([
        category,
        past ? category : null,
        past ? category : null,
        alt,
        remember ? category : null,
      ]);
      undoMerchantGroup(ws, 1, result.token);
      expect([selected, same, other, manual].map(read)).toEqual([alt, null, null, alt]);
    }
});

it("matches a bank credit only with explicitly selected memo and signed charge in the same currency", () => {
  const { a, ws, db, add } = setup();
  function credit(memo: string, amount = 10, unit = "ILS") {
    const id = add(a, "זיכוי מבנק לדוגמה", "income");
    db.prepare("UPDATE transactions SET memo=?,charged_amount=?,charged_currency=? WHERE id=?").run(
      memo,
      amount,
      unit,
      id,
    );
    return id;
  }
  const first = credit("Synthetic tenant"),
    same = credit("Synthetic tenant"),
    different = credit("Synthetic sender");
  const v = merchantPreview(ws, first);
  const g = [...v.groups, ...v.others].find((g) => g.picked)!;
  const cat = v.categories.find((c) => c.name === "Rental Income")!.id;
  const opts = selection(ws, { transactionId: first, version: v.version });
  expect(() => applyMerchantGroup(ws, 1, g.revision, cat, true, opts)).toThrow();
  const result = applyMerchantGroup(ws, 1, g.revision, cat, true, {
    ...opts,
    matchMemo: true,
    matchAmount: true,
  });
  expect(result.count).toBe(2);
  const later = credit("Synthetic tenant", 10, "₪"),
    wrong = credit("Synthetic tenant", 10.01),
    fx = credit("Synthetic tenant", 10, "USD"),
    missing = credit("");
  categorizeWithStats(ws);
  const read = (id: number) =>
    (
      db.prepare("SELECT category_id AS c FROM transactions WHERE id=?").get(id) as {
        c: number | null;
      }
    ).c;
  expect([first, same, different, later, wrong, fx, missing].map(read)).toEqual([
    cat,
    cat,
    null,
    cat,
    null,
    null,
    null,
  ]);
  expect(JSON.stringify(merchantPreview(ws))).not.toContain("Synthetic tenant");
  expect(merchantPreview(ws).learned).toHaveLength(1);
});

it("keeps a bulk rule manageable after renaming its last matching row", async () => {
  const { a, b, ws, db, add, category } = setup();
  const { editTransactions } = await import("@/server/db/queries/transaction-edits");
  const x = add(a),
    y = add(b);
  editTransactions(db, ws, { ids: [x, y], categoryId: category, remember: true });
  expect(merchantPreview(ws).learned).toHaveLength(1);
  db.prepare("UPDATE transactions SET description='Changed shop' WHERE workspace_id=?").run(ws);
  const list = merchantPreview(ws).learned;
  expect(list).toHaveLength(1);
  forgetGroup(ws, list[0].revision);
  add(a);
  expect(categorizeWithStats(ws).done).toBe(0);
});

it("clears review after manual group assignment and restores it on undo", async () => {
  const { a, ws, add, category } = setup();
  const { queryTransactions } = await import("@/server/db/queries/transactions");
  add(a);
  const result = applyMerchantGroup(ws, 1, merchantPreview(ws).groups[0].revision, category, false);
  expect(queryTransactions(ws, { needsReview: true }).total).toBe(0);
  undoMerchantGroup(ws, 1, result.token);
  expect(queryTransactions(ws, { needsReview: true }).total).toBe(1);
});

it("keeps earlier rows untouched and never duplicates saved future choices in bulk", async () => {
  const { a, ws, db, add, category } = setup();
  const { editTransactions } = await import("@/server/db/queries/transaction-edits");
  const prior = add(a),
    x = add(a),
    y = add(a);
  for (const id of [x, y])
    editTransactions(db, ws, { ids: [id], categoryId: category, remember: true });
  add(a);
  expect(categorizeWithStats(ws).sources.memory).toBe(1);
  expect(db.prepare("select category_id from transactions where id=?").get(prior)).toEqual({
    category_id: null,
  });
  expect(
    db.prepare("select count(*) n from merchant_categories where workspace_id=?").get(ws),
  ).toEqual({ n: 1 });
});

it("allows removing an older manual mapping for a visible merchant", async () => {
  const { a, ws, add, category } = setup();
  const { recordMerchantCategory } = await import("@/server/lib/merchant-memory");
  add(a, "Example shop");
  recordMerchantCategory(ws, "Example shop", category, "expense", "user");
  const list = merchantPreview(ws).learned;
  expect(list).toHaveLength(1);
  forgetGroup(ws, list[0].revision);
  expect(merchantPreview(ws).learned).toHaveLength(0);
});

it("never writes a bare bank narrative into older merchant memory", async () => {
  const { ws, db } = setup();
  const { recordMerchantCategory } = await import("@/server/lib/merchant-memory");
  const cat = merchantPreview(ws).categories.find((c) => c.name === "Rental Income")!.id;
  recordMerchantCategory(ws, "זיכוי מבנק לדוגמה", cat, "income", "user");
  expect(
    db.prepare("select count(*) n from merchant_categories where workspace_id=?").get(ws),
  ).toEqual({ n: 0 });
});
