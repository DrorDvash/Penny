import { expect, it } from "vitest";
import { getDb } from "@/server/db";
import {
  getTransactionsForCategorization,
  getUncategorizedIdsByKind,
} from "@/server/db/queries/transactions";
import { categorizeLocally } from "@/server/sync/categorize-local";
import { addGenericPattern } from "@/server/lib/generic-descriptions";

it("revisits old unassigned purchases across currencies without rewriting money or classifications", () => {
  const db = getDb();
  const run = db
    .prepare(
      "INSERT INTO sync_runs (workspace_id,provider,started_at,status,scrape_from_date) VALUES (1,'cal',datetime('now'),'completed','2020-01-01')",
    )
    .run().lastInsertRowid;
  const insert = db.prepare(`INSERT INTO transactions
     (workspace_id,account_number,date,processed_date,original_amount,original_currency,charged_amount,charged_currency,
      description,type,status,provider,sync_run_id,dedup_hash,kind)
     VALUES (1,'TEST','2020-01-01','2020-01-01',-10,?,-40,?,?,'normal','completed','cal',?,?,'expense')`);
  let seq = 0;
  const add = (charge: string | null, original = "ILS", name = "שופרסל דיל") =>
    Number(insert.run(original, charge, name, run, `fixture-${seq++}`).lastInsertRowid);
  const cases: [string | null, string, string][] = [
    ["ils", "ILS", "ILS"],
    [" ₪ ", "ILS", "ILS"],
    ["nis", "ILS", "ILS"],
    ['ש"ח', "ILS", "ILS"],
    ["ש״ח", "ILS", "ILS"],
    [" ILS ", "ILS", "ILS"],
    ["", "ILS", "ILS"],
    [null, "USD", "USD"],
    ["ILS", "USD", "ILS"],
    ["usd", "USD", "USD"],
    ["EUR", "EUR", "EUR"],
    ["USD", "ILS", "USD"],
  ];
  const ids = cases.map(([charge, original]) => add(charge, original));
  db.prepare("UPDATE transactions SET needs_review=1 WHERE id=?").run(ids[9]);
  const unknown = add("USD", "USD", "ZZQ UNKNOWN SHOP");
  addGenericPattern(1, "בדיקה כללית");
  const generic = add("EUR", "EUR", "שופרסל דיל בדיקה כללית");
  const protectedIds = [unknown, generic];
  for (const clause of [
    "is_excluded=1",
    "kind='transfer'",
    "deleted_at=datetime('now')",
    "category_source='user'",
  ]) {
    const id = add("USD");
    db.prepare("UPDATE transactions SET " + clause + " WHERE id=?").run(id);
    protectedIds.push(id);
  }
  const manual = add("NIS");
  db.prepare(
    "UPDATE transactions SET category_id=(SELECT id FROM categories WHERE workspace_id=1 AND name='Restaurants'), category_source='user' WHERE id=?",
  ).run(manual);
  const money = () =>
    db
      .prepare(
        "SELECT id,original_amount,original_currency,charged_amount,charged_currency,dedup_hash FROM transactions ORDER BY id",
      )
      .all();
  const spend = () =>
    db.prepare("SELECT SUM(spend) AS total FROM v_spend_rows WHERE workspace_id=1").get();
  const before = money(),
    total = spend();
  const projected = new Map(getTransactionsForCategorization(1, ids).map((t) => [t.id, t]));
  expect(ids.map((id) => projected.get(id)?.currency)).toEqual(cases.map((c) => c[2]));
  expect(getUncategorizedIdsByKind(1, "expense")).toEqual(expect.arrayContaining(ids));
  expect(getUncategorizedIdsByKind(1, "expense", "ils")).not.toContain(ids[9]);
  expect(categorizeLocally(1)).toBe(ids.length);
  expect(categorizeLocally(1)).toBe(0);
  const category = db
    .prepare(
      "SELECT c.name FROM transactions t LEFT JOIN categories c ON c.id=t.category_id WHERE t.id=?",
    )
    .pluck();
  for (const id of ids) expect(category.get(id)).toBe("Groceries");
  for (const id of protectedIds) expect(category.get(id)).toBeNull();
  expect(category.get(manual)).toBe("Restaurants");
  expect(db.prepare("SELECT needs_review FROM transactions WHERE id=?").pluck().get(ids[9])).toBe(
    1,
  );
  expect(money()).toEqual(before);
  expect(spend()).toEqual(total);
});
