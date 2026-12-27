import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const MIGRATIONS = path.join(process.cwd(), "src/server/db/migrations");

interface Template {
  dir: string;
  file: string;
}

let full: Template;
let ordered: Template;

function applyMigrations(db: Database.Database, upTo = "999") {
  for (const file of fs
    .readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql") && name <= upTo)
    .sort())
    db.exec(fs.readFileSync(path.join(MIGRATIONS, file), "utf8"));
}

/** Migrating 130 files takes long enough on Windows CI to trip a test timeout; build it once. */
function makeTemplate(upTo: string, label: string): Template {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `penny-currency-views-${label}-`));
  const file = path.join(dir, "penny.db");
  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  applyMigrations(db, upTo);
  db.close();
  return { dir, file };
}

function fromTemplate(template: Template, label: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `penny-currency-views-${label}-`));
  const file = path.join(dir, "penny.db");
  fs.copyFileSync(template.file, file);
  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  return { db, dir };
}

beforeAll(() => {
  full = makeTemplate("999", "full");
  ordered = makeTemplate("107", "107");
}, 300_000);

afterAll(() => {
  for (const template of [full, ordered]) {
    if (template) fs.rmSync(template.dir, { recursive: true, force: true });
  }
});

function migratedDb() {
  const { db, dir } = fromTemplate(full, "spend");
  db.prepare(
    "INSERT INTO sync_runs (workspace_id, provider, started_at, status, scrape_from_date) VALUES (1, 'file', '2026-11-01', 'completed', '2026-11-01')",
  ).run();
  return { db, dir };
}

function insert(
  db: Database.Database,
  hash: string,
  chargedCurrency: string | null,
  originalCurrency: string,
  amount: number,
) {
  db.prepare(
    `INSERT INTO transactions (
       workspace_id, account_number, date, processed_date, original_amount, original_currency,
       charged_amount, charged_currency, description, type, status, provider, sync_run_id,
       dedup_hash, kind, flow_type
     ) VALUES (1, 'acc', '2026-11-01', '2026-11-01', ?, ?, ?, ?, 'x', 'normal', 'completed',
       'file', 1, ?, 'expense', 'expense')`,
  ).run(amount, originalCurrency, amount, chargedCurrency, hash);
}

describe("currency-guarded spending views", () => {
  it("recognizes shekel symbols in booked currency and keeps foreign units separate", () => {
    const { db, dir } = migratedDb();
    try {
      insert(db, "code", "ILS", "ILS", -10);
      insert(db, "cal", "₪", "₪", -20);
      insert(db, "settled", " ₪ ", "USD", -30);
      insert(db, "fallback", null, 'ש"ח', -40);
      insert(db, "blank", " ", " nis ", -50);
      insert(db, "foreign", "USD", "₪", -60);
      insert(db, "unknown", "?", "ILS", -70);
      insert(db, "empty", null, "", -80);
      insert(db, "salary", "ש״ח", "ILS", 90);
      db.prepare(
        "UPDATE transactions SET kind='income',flow_type='income' WHERE dedup_hash='salary'",
      ).run();
      const sum = (sql: string) => db.prepare(sql).pluck().get();
      expect(sum("SELECT SUM(spend) FROM v_spend_rows")).toBe(150);
      expect(sum("SELECT SUM(personal_amount) FROM v_income_rows")).toBe(90);
      expect(sum("SELECT SUM(cash_amount) FROM v_cash_rows")).toBe(-60);
      expect(sum("SELECT charged_currency FROM transactions WHERE dedup_hash='cal'")).toBe("₪");
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves legacy non-ILS charged amounts out of spend and cash totals", () => {
    const { db, dir } = migratedDb();
    try {
      insert(db, "ils", "ILS", "ILS", -10);
      insert(db, "ils-null", null, "ILS", -20);
      insert(db, "usd", "USD", "USD", -100);
      insert(db, "usd-null", null, "USD", -50);

      const spend = db.prepare("SELECT spend FROM v_spend_rows ORDER BY transaction_id").all();
      expect(spend).toEqual([{ spend: 10 }, { spend: 20 }]);

      const cash = db
        .prepare("SELECT cash_amount AS amount FROM v_cash_rows ORDER BY transaction_id")
        .all();
      expect(cash).toEqual([{ amount: -10 }, { amount: -20 }]);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps the guarded views when 108 runs after 062 and 101", { timeout: 180_000 }, () => {
    const { db, dir } = fromTemplate(ordered, "order");
    try {
      db.exec(fs.readFileSync(path.join(MIGRATIONS, "108_currency_views.sql"), "utf8"));
      db.exec(fs.readFileSync(path.join(MIGRATIONS, "113_report_view.sql"), "utf8"));
      db.exec(fs.readFileSync(path.join(MIGRATIONS, "114_flow_trigger_fix.sql"), "utf8"));
      db.prepare(
        "INSERT INTO sync_runs (workspace_id, provider, started_at, status, scrape_from_date) VALUES (1, 'file', '2026-11-01', 'completed', '2026-11-01')",
      ).run();
      insert(db, "before-upgrade", "₪", "₪", -25);
      const snapshot = () => db.prepare("SELECT * FROM transactions").all();
      const prior = snapshot();
      const total = () => db.prepare("SELECT SUM(spend) FROM v_spend_rows").pluck().get();
      expect(total()).toBeNull();
      db.exec(fs.readFileSync(path.join(MIGRATIONS, "134_shekel_reporting.sql"), "utf8"));
      expect(total()).toBe(25);
      expect(snapshot()).toEqual(prior);
      expect(db.pragma("quick_check", { simple: true })).toBe("ok");

      const orderedViews = db
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'view' AND name IN ('v_spend_rows','v_cash_rows') ORDER BY name",
        )
        .all();

      const fresh = fromTemplate(full, "fresh");
      try {
        const expected = fresh.db
          .prepare(
            "SELECT name, sql FROM sqlite_master WHERE type = 'view' AND name IN ('v_spend_rows','v_cash_rows') ORDER BY name",
          )
          .all();
        expect(orderedViews).toEqual(expected);
      } finally {
        fresh.db.close();
        fs.rmSync(fresh.dir, { recursive: true, force: true });
      }
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
