import type Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// L1/L3: the 90-day account forecast. It decides which bank pays each card and where salary lands,
// so an empty workspace must return null, a saved link must win over the inference, and a mapping
// to an account that no longer exists must be refused.
process.env.PENNY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "penny-accounts-"));

let forecast: typeof import("@/server/insights/accounts-forecast");
let db: Database.Database;
let workspace = 1;
let runId = 1;

beforeAll(async () => {
  db = (await import("@/server/db")).getDb();
  forecast = await import("@/server/insights/accounts-forecast");
  workspace = Number(
    db.prepare("INSERT INTO workspaces (name, slug) VALUES ('Forecast', 'forecast')").run()
      .lastInsertRowid,
  );
  runId = Number(
    db
      .prepare(
        `INSERT INTO sync_runs (workspace_id, provider, started_at, status, scrape_from_date)
         VALUES (?, 'max', '2026-01-01', 'completed', '2026-01-01')`,
      )
      .run(workspace).lastInsertRowid,
  );
});

function addBalance(account: string, provider: string, balance: number): void {
  db.prepare(
    `INSERT INTO account_balances (workspace_id, provider, account_number, balance, drift, updated_at)
     VALUES (?, ?, ?, ?, NULL, '2026-01-14')`,
  ).run(workspace, provider, account, balance);
}

function addCard(card: string, provider: string, date: string, amount: number): void {
  db.prepare(
    `INSERT INTO transactions
       (workspace_id, account_number, date, processed_date, original_amount, original_currency,
        charged_amount, charged_currency, description, type, status, provider, sync_run_id,
        kind, dedup_hash)
     VALUES (?, ?, ?, ?, ?, 'ILS', ?, 'ILS', 'Card charge', 'normal', 'completed', ?, ?, 'expense', ?)`,
  ).run(workspace, card, date, date, amount, amount, provider, runId, `card-${card}-${date}`);
}

describe("buildAccountsForecast", () => {
  it("returns null when the workspace has no synced bank balance", () => {
    expect(forecast.buildAccountsForecast(workspace, "2026-01-15")).toBeNull();
  });

  it("builds a payload with banks, cards and inferred card links", () => {
    addBalance("1001", "leumi", 12_000);
    addBalance("2002", "hapoalim", 4_000);
    addCard("9999", "max", "2026-01-05", -500);
    addCard("8888", "isracard", "2026-01-06", -300);

    const payload = forecast.buildAccountsForecast(workspace, "2026-01-15", 30);
    expect(payload).not.toBeNull();
    expect(payload!.accounts.length).toBeGreaterThanOrEqual(2);
    expect(payload!.cardBanks.length).toBeGreaterThanOrEqual(2);
    expect(payload!.cardBanks.every((link) => link.inferred)).toBe(true);
  });

  it("saves only a link between an existing card and an existing bank", () => {
    expect(forecast.saveCardBankMapping(workspace, "9999", "1001")).toBe(true);
    expect(forecast.saveCardBankMapping(workspace, "9999", "missing-bank")).toBe(false);
    expect(forecast.saveCardBankMapping(workspace, "missing-card", "1001")).toBe(false);

    const payload = forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
    const linked = payload.cardBanks.find((link) => link.card === "9999");
    expect(linked).toMatchObject({ bank: "1001", inferred: false });

    expect(forecast.saveCardBankMapping(workspace, "9999", null)).toBe(true);
    const after = forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
    expect(after.cardBanks.find((link) => link.card === "9999")?.inferred).toBe(true);
  });

  it("ignores a stored mapping that points at a removed bank", async () => {
    const { setWorkspaceSetting } = await import("@/server/db/queries/settings");
    setWorkspaceSetting(workspace, "forecast_card_banks", JSON.stringify({ "9999": "gone" }));
    const payload = forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
    expect(payload.cardBanks.find((link) => link.card === "9999")?.bank).not.toBe("gone");
  });

  it("counts a card bill dated today unless a matching bank transfer paid it", () => {
    addCard("7777", "max", "2026-01-15", -250);
    const due = forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
    expect(due.events.find((e) => e.card === "7777" && e.date === "2026-01-15")).toMatchObject({
      amount: -250,
    });
    const linked = due.cardBanks.find((link) => link.card === "7777")!;
    const bank = due.accounts.find((a) => a.account === linked.bank)!;
    expect(bank.points[0]).toMatchObject({
      date: "2026-01-15",
      expected: bank.startBalance - 250,
    });

    db.prepare(
      `INSERT INTO transactions
         (workspace_id, account_number, date, processed_date, original_amount, original_currency,
          charged_amount, charged_currency, description, type, status, provider, sync_run_id,
          kind, dedup_hash)
       VALUES (?, ?, '2026-01-15', '2026-01-15', -250, 'ILS', -250, 'ILS', 'card settlement',
         'normal', 'completed', 'leumi', ?, 'transfer', 'transfer-7777')`,
    ).run(workspace, linked.bank, runId);

    const paid = forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
    expect(paid.events.find((e) => e.card === "7777" && e.date === "2026-01-15")).toBeUndefined();
    const paidBank = paid.accounts.find((a) => a.account === linked.bank)!;
    expect(paidBank.points[0].expected).toBe(paidBank.startBalance);
  });
});

it("keeps external card purchases without charging a connected bank or silently inferring one", async () => {
  const { EXTERNAL_BANK } = await import("@/lib/balance-forecast");
  const { computeCashAhead } = await import("@/server/insights/cash-ahead");
  const due = () => computeCashAhead(workspace, "2026-01-15").billsDue;
  addCard("outside", "max", "2026-01-15", -330);
  const bills = () => forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
  expect(bills().events.some((e) => e.card === "outside")).toBe(true);
  const original = due();
  expect(forecast.saveCardBankMapping(workspace, "outside", EXTERNAL_BANK)).toBe(true);
  expect(bills().cardBanks.find((l) => l.card === "outside")).toMatchObject({
    bank: EXTERNAL_BANK,
    inferred: false,
  });
  expect(bills().events.some((e) => e.card === "outside")).toBe(false);
  expect(due()).toBe(original - 330);
  expect(forecast.externallyPaidCards(workspace).has("outside")).toBe(true);
  expect(forecast.saveCardBankMapping(workspace, "outside", null)).toBe(true);
  expect(bills().events.some((e) => e.card === "outside")).toBe(true);
});

it("keeps identical digits independent as a second issuer is added", async () => {
  const { EXTERNAL_BANK } = await import("@/lib/balance-forecast");
  const { computeCashAhead } = await import("@/server/insights/cash-ahead");
  function charge(provider: string, date: string, amount: number) {
    const id = Number(
      db
        .prepare(
          "INSERT INTO accounts(workspace_id,provider,kind,number,label) VALUES(?,?,'card','4455','Test')",
        )
        .run(workspace, provider).lastInsertRowid,
    );
    addCard("4455", provider, date, amount);
    db.prepare(
      "UPDATE transactions SET account_id=? WHERE workspace_id=? AND account_number='4455' AND provider=?",
    ).run(id, workspace, provider);
    return "card:" + id;
  }
  const first = charge("max", "2026-01-15", -120);
  expect(forecast.saveCardBankMapping(workspace, "4455", EXTERNAL_BANK)).toBe(true);
  const second = charge("isracard", "2026-01-16", -230);
  expect(forecast.saveCardBankMapping(workspace, "4455", "1001")).toBe(false);
  expect(forecast.saveCardBankMapping(workspace, second, "1001")).toBe(true);
  const payload = forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
  expect(payload.cardBanks.find((l) => l.card === first)).toMatchObject({
    bank: EXTERNAL_BANK,
    inferred: false,
  });
  expect(payload.cardBanks.find((l) => l.card === second)).toMatchObject({
    bank: "1001",
    inferred: false,
  });
  expect(payload.events.some((e) => e.card === first)).toBe(false);
  expect(payload.events.some((e) => e.card === second)).toBe(true);
  const before = computeCashAhead(workspace, "2026-01-15").billsDue;
  expect(forecast.saveCardBankMapping(workspace, first, null)).toBe(true);
  expect(computeCashAhead(workspace, "2026-01-15").billsDue - before).toBe(120);
});

it("distinguishes two shared logins when even the issuer and account id are equal", async () => {
  const { EXTERNAL_BANK } = await import("@/lib/balance-forecast");
  const account = db
    .prepare(
      "INSERT INTO accounts(workspace_id,provider,kind,number,label) VALUES(?,'max','card','5678','Synthetic')",
    )
    .run(workspace).lastInsertRowid;
  function add(label: string, date: string) {
    const login = db
      .prepare(
        "INSERT INTO bank_credentials(workspace_id,provider,label,credentials_encrypted,iv,auth_tag) VALUES (?,'max',?,x'00',x'00',x'00')",
      )
      .run(workspace, label).lastInsertRowid;
    addCard("5678", "max", date, -100);
    db.prepare(
      "UPDATE transactions SET account_id=?,credential_id=? WHERE workspace_id=? AND account_number='5678' AND date=?",
    ).run(account, login, workspace, date);
  }
  add("First fixture", "2026-01-15");
  add("Second fixture", "2026-01-16");
  const bills = () => forecast.buildAccountsForecast(workspace, "2026-01-15", 30)!;
  const links = bills().cardBanks.filter((l) => l.cardName.includes("5678"));
  expect(links).toHaveLength(2);
  expect(links[0].cardName).not.toBe(links[1].cardName);
  expect(forecast.saveCardBankMapping(workspace, links[0].card, EXTERNAL_BANK)).toBe(true);
  const events = bills().events;
  expect(events.some((e) => e.card === links[0].card)).toBe(false);
  expect(events.some((e) => e.card === links[1].card)).toBe(true);
});
