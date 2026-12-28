import { it, expect } from "vitest";
import { getDb } from "@/server/db";
import { createWorkspace } from "@/server/db/queries/workspaces";
import { saveBankCredentials } from "@/server/db/queries/bank-credentials";
import { createSyncRun } from "@/server/db/queries/sync-runs";
import { saveSyncTransactions } from "@/server/db/queries/transactions";
import { PATCH } from "@/app/api/transactions/manual/route";
import { GET, POST } from "@/app/api/rules/merchants/route";
import { israelToday } from "@/lib/dates";
import { setAccountShare } from "@/server/db/queries/account-shares";
let n = 0;
function setup() {
  const db = getDb(),
    ws = createWorkspace("Fixture " + ++n).id;
  const cred = saveBankCredentials(ws, "max", { password: "fixture" });
  const request = (path: string, method = "GET", body?: unknown) =>
    new Request("http://localhost/api/" + path, {
      method,
      headers: { "content-type": "application/json", "x-workspace-id": String(ws) },
      body: body ? JSON.stringify(body) : undefined,
    });
  const load = async (id: number) => (await GET(request("rules/merchants?costFor=" + id))).json();
  const entry = (
    identifier: string,
    amount = -100,
    accountNumber = "fixture-1234",
    chargedCurrency = "ILS",
    description = "Synthetic Electric",
    status: "pending" | "completed" = "completed",
    date = israelToday(),
  ) => ({
    description,
    identifier,
    accountNumber,
    chargedCurrency,
    date,
    status,
    processedDate: date,
    originalAmount: amount,
    chargedAmount: amount,
    originalCurrency: chargedCurrency,
    type: "normal" as const,
  });
  const save = (...items: ReturnType<typeof entry>[]) =>
    saveSyncTransactions(
      ws,
      items,
      "max",
      cred,
      createSyncRun(ws, "max", cred, "2026-01-01"),
      items.map((i) => i.accountNumber),
    );
  const row = (id: string) =>
    db
      .prepare(
        "SELECT id,category_id,account_id,cost_type_override AS cost FROM transactions WHERE workspace_id=? AND identifier=?",
      )
      .get(ws, id) as {
      id: number;
      cost: string | null;
      category_id: number | null;
      account_id: number;
    };
  const patch = (id: number, value: string | null, expected: string | null, costRule?: unknown) =>
    PATCH(
      request("transactions/manual?id=" + id, "PATCH", {
        costTypeOverride: value,
        expectedCostType: expected,
        costRule,
      }),
    );
  const forget = (revision: string) =>
    POST(request("rules/merchants", "POST", { forgetCost: revision }));
  const list = async () => (await (await GET(request("rules/merchants"))).json()).costRules;
  return { ws, entry, save, row, load, patch, forget, list };
}
it("keeps a variable-price utility fixed across shared cards without editing the category or history", async () => {
  const { entry, save, row, load, patch, list, forget } = setup();
  save(entry("a"), entry("old", -20));
  const id = row("a").id;
  const { version } = await load(id);
  expect(version).toMatch(/^[a-f0-9]{64}$/);
  expect((await patch(id, "fixed", null, { version, amount: false, current: false })).status).toBe(
    200,
  );
  save(
    entry("b", -145, "other-4444"),
    entry("c", -70),
    entry("d", 10),
    entry("no", -100, "fixture-1234", "ILS", "Other vendor"),
    entry("past", -25, "fixture-1234", "ILS", "Synthetic Electric", "completed", "2020-01-01"),
  );
  expect(["a", "b", "c", "old", "d", "no", "past"].map((x) => row(x)?.cost)).toEqual([
    "fixed",
    "fixed",
    "fixed",
    null,
    null,
    null,
    null,
  ]);
  expect(row("c").category_id).toBeNull();
  expect((await patch(row("c").id, null, "fixed")).status).toBe(200);
  save(entry("c", -70));
  expect(row("c").cost).toBeNull();
  const [rule] = await list();
  expect((await forget(rule.revision)).status).toBe(200);
  save(entry("later", -85));
  expect(row("later").cost).toBeNull();
  expect(row("b").cost).toBe("fixed");
});
it("matches billed currency and cents, supports account exceptions and rejects stale choices", async () => {
  const { entry, save, row, load, patch, ws } = setup();
  save(entry("a"));
  const { id, account_id } = row("a");
  const version = (await load(id)).version;
  const rule = { version, amount: true, current: true };
  expect((await patch(id, "fixed", null, rule)).status).toBe(200);
  expect((await patch(id, "variable", "fixed", rule)).status).toBe(409);
  expect(row("a").cost).toBe("fixed");
  save(
    entry("b", -100, "fixture-1234", "₪"),
    entry("c", -100.01),
    entry("d", -100, "other"),
    entry("e", -100, "fixture-1234", "USD"),
    entry("p", -100, "fixture-1234", "ILS", "Synthetic Electric", "pending"),
  );
  expect(["b", "c", "d", "e", "p"].map((x) => row(x)?.cost)).toEqual([
    "fixed",
    null,
    null,
    null,
    null,
  ]);
  save(entry("p"));
  expect(row("p").cost).toBe("fixed");
  setAccountShare(ws, account_id, "private", null);
  save(entry("f"));
  expect(row("f").cost).toBeNull();
});

it("keeps merchant exceptions separate from the general rule and never copies a rule to another household", async () => {
  const a = setup(),
    b = setup();
  const bill = (id: string, price: number, card = "fixture-1234") =>
    a.entry(id, price, card, "ILS", "חברת חשמל לדוגמה");
  a.save(bill("a", -89), bill("b", -129));
  const set = async (key: string, type: string, amount: boolean, current: boolean) => {
    const { id } = a.row(key);
    const { version } = await a.load(id);
    expect((await a.patch(id, type, null, { version, amount, current })).status).toBe(200);
  };
  await set("a", "fixed", false, false);
  await set("b", "variable", true, false);
  a.save(bill("match", -129), bill("monthly", -270), bill("other", -129, "second-card"));
  expect(["match", "monthly", "other"].map((id) => a.row(id).cost)).toEqual([
    "variable",
    "fixed",
    "variable",
  ]);
  b.save(bill("cross", -89));
  expect(b.row("cross").cost).toBeNull();
  expect(await b.list()).toEqual([]);
  const [first] = await a.list();
  expect((await b.forget(first.revision)).status).toBe(409);
});
