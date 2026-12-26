import { beforeAll, expect, it } from "vitest";

let db: import("better-sqlite3").Database;
let ws: number,
  other: number,
  card: number,
  twin: number,
  bank: number,
  secret: number,
  totals: number,
  foreign: number;
let editor: string, viewer: string, admin: string;

beforeAll(async () => {
  db = (await import("@/server/db")).getDb();
  const { createWorkspace } = await import("@/server/db/queries/workspaces");
  const { createUser, newSession } = await import("@/server/lib/user-access");
  const { setAccountShare } = await import("@/server/db/queries/account-shares");
  ws = createWorkspace("Cards").id;
  other = createWorkspace("Other").id;
  function add(number: string, provider = "max", kind = "card", workspace = ws) {
    const run = db
      .prepare(
        `INSERT INTO sync_runs (workspace_id, provider, started_at, status, scrape_from_date)
       VALUES (?, ?, '2026-01-01', 'completed', '2026-01-01')`,
      )
      .run(workspace, provider).lastInsertRowid;
    const id = Number(
      db
        .prepare(
          "INSERT INTO accounts (workspace_id,provider,kind,number,label) VALUES (?,?,?,?,'Original')",
        )
        .run(workspace, provider, kind, number).lastInsertRowid,
    );
    for (const [seq, type] of ["expense", "expense", "transfer"].entries()) {
      db.prepare(
        `INSERT INTO transactions
      (workspace_id,account_id,account_number,date,processed_date,original_amount,original_currency,
      charged_amount,charged_currency,description,type,status,provider,sync_run_id,dedup_hash,dedup_sequence,kind)
      VALUES (?,?,?,'2026-01-02','2026-01-02',-12,'ILS',-12,'ILS','Example','normal','completed',?,?,?,?,?)`,
      ).run(workspace, id, number, provider, run, String(id), seq, type);
    }
    return id;
  }
  card = add("fixture-0023");
  twin = add("second-0023"); // Same provider and ending, distinct account.
  bank = add("9944", "leumi", "bank");
  secret = add("9911");
  totals = add("9922");
  foreign = add("9933", "max", "card", other);
  setAccountShare(ws, secret, "private", "other");
  setAccountShare(ws, totals, "totals", "other");
  function login(role: "viewer" | "editor" | "admin") {
    const user = createUser(role, "cards-" + role, "correct-horse-battery", role === "admin");
    if (role !== "admin")
      db.prepare("INSERT INTO workspace_members(user_id,workspace_id,role) VALUES(?,?,?)").run(
        user,
        ws,
        role,
      );
    if (role === "editor")
      db.prepare(
        "INSERT INTO workspace_member_links(user_id,workspace_id,member_id) VALUES(?,?,'member')",
      ).run(user, ws);
    return "penny-user=" + newSession(user);
  }
  admin = login("admin");
  editor = login("editor");
  viewer = login("viewer");
});

async function get(query = "", cookie = editor, workspace = ws) {
  const { GET } = await import("@/app/api/transactions/route");
  return GET(
    new Request("http://localhost/api/transactions?includeCards=1&" + query, {
      headers: { cookie, "x-workspace-id": String(workspace) },
    }),
  );
}
async function rename(
  id: number,
  nickname: string,
  previousNickname = "",
  cookie = editor,
  workspace = ws,
) {
  const { PATCH } = await import("@/app/api/accounts/[id]/route");
  return PATCH(
    new Request("http://localhost/api/accounts/" + id, {
      method: "PATCH",
      headers: { cookie, "x-workspace-id": String(workspace) },
      body: JSON.stringify({ nickname, previousNickname }),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

it("filters by account before pagination and keeps both identical expenses", async () => {
  const page = await (await get("cardId=" + card + "&kind=expense&limit=1&offset=1")).json();
  expect(page.total).toBe(2);
  expect(page.transactions).toHaveLength(1);
  expect(page.transactions[0].card).toEqual({
    id: card,
    last4: "0023",
    currency: "ILS",
    provider: "max",
    nickname: "",
  });
  expect(page.cards).toHaveLength(2);
  expect(page.cards).toContainEqual(
    expect.objectContaining({ id: twin, provider: "max", last4: "0023" }),
  );
  expect((await (await get("cardId=" + card + "&provider=cal")).json()).total).toBe(0);
  expect((await (await get("provider=leumi")).json()).transactions[0].card).toBeUndefined();
});

it("stores and clears a shared nickname without renaming the import source or its twin", async () => {
  expect((await rename(card, "  נסיעות  ")).status).toBe(200);
  const page = await (await get("cardId=" + card, viewer)).json();
  expect(page.canEditCards).toBe(false);
  expect(page.transactions[0].card.nickname).toBe("נסיעות");
  expect(page.cards).toContainEqual(expect.objectContaining({ id: twin, nickname: "" }));
  expect(db.prepare("SELECT label FROM accounts WHERE id=?").get(card)).toEqual({
    label: "Original",
  });
  expect((await rename(card, "stale")).status).toBe(409);
  expect((await rename(card, "", "נסיעות")).status).toBe(200);
  expect((await (await get("cardId=" + card)).json()).transactions[0].card.nickname).toBe("");
});

it("rejects malformed filters, control characters, long names and card numbers", async () => {
  for (const q of ["cardId=0", "cardId=-2", "cardId=1&cardId=2", "cardId=1.5"])
    expect((await get(q)).status).toBe(400);
  for (const s of ["x".repeat(41), "a\u202eb", "0000 0000 0000 0000"])
    expect((await rename(card, s)).status).toBe(400);
});

it("prevents direct lookups of restricted, non-card and foreign IDs", async () => {
  expect((await rename(secret, "Restricted", "", admin)).status).toBe(200);
  expect((await rename(card, "New", "", viewer)).status).toBe(403);
  expect((await get("", editor, other)).status).toBe(403);
  for (const id of [secret, totals, foreign, bank]) {
    for (const cookie of [editor, viewer]) {
      const data = await (await get("cardId=" + id, cookie)).json();
      expect(data.total).toBe(0);
      expect(data.cards).toHaveLength(2);
      expect(JSON.stringify(data)).not.toContain("Restricted");
    }
    expect((await rename(id, "New")).status).toBe(404);
  }
});

it("rechecks visibility after a share is withdrawn", async () => {
  const { setAccountShare } = await import("@/server/db/queries/account-shares");
  setAccountShare(ws, twin, "private", "other");
  try {
    expect((await rename(twin, "New")).status).toBe(404);
    expect((await (await get("cardId=" + twin)).json()).total).toBe(0);
  } finally {
    setAccountShare(ws, twin, "shared", null);
  }
});

it("keeps three cards from one connection separate across repeat and overlapping syncs", async () => {
  const { createWorkspace } = await import("@/server/db/queries/workspaces");
  const { createSyncRun } = await import("@/server/db/queries/sync-runs");
  const { insertTransactions } = await import("@/server/db/queries/transactions");
  const workspace = createWorkspace("Single login").id;
  const connection = Number(
    db
      .prepare(
        "INSERT INTO bank_credentials (workspace_id, provider, label, credentials_encrypted, iv, auth_tag) VALUES (?, 'max', 'Fixture', x'00', x'00', x'00')",
      )
      .run(workspace).lastInsertRowid,
  );
  const rows = ["0001", "0002", "0003"].map((accountNumber) => ({
    accountNumber,
    date: "2026-01-05",
    processedDate: "2026-01-05",
    description: "Synthetic",
    originalAmount: -10,
    originalCurrency: "ILS",
    chargedAmount: -10,
    type: "normal" as const,
    status: "completed" as const,
  }));
  const sync = (batch: typeof rows) =>
    insertTransactions(
      workspace,
      batch,
      "max",
      connection,
      createSyncRun(workspace, "max", connection, "2026-01-01"),
    );
  sync(rows);
  const first = await (await get("", admin, workspace)).json();
  expect(first.cards).toHaveLength(3);
  const id = first.cards[1].id;
  expect((await rename(id, "Travel", "", admin, workspace)).status).toBe(200);
  sync(rows);
  sync([rows[1], { ...rows[1], date: "2026-01-06" }]);
  const page = await (
    await get("cardId=" + id + "&credentialIds=" + connection, admin, workspace)
  ).json();
  expect(page.total).toBe(2);
  for (const row of page.transactions)
    expect(row.card).toMatchObject({ id, last4: "0002", nickname: "Travel" });
  expect((await (await get("", admin, workspace)).json()).total).toBe(4);
});
