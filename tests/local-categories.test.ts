import { expect, it } from "vitest";
import { getAllCategories } from "@/server/db/queries/categories";

import { categorizeRow } from "@/lib/import/categorize";
import { isGeneric } from "@/lib/import/generic";
import { getDb } from "@/server/db";
import { categorizeWithStats } from "@/server/sync/categorize-local";
import {
  normalizeMerchant,
  recordMerchantCategory,
  lookupMerchantCategoriesBulk,
} from "@/server/lib/merchant-memory";
it("keeps specific products ahead of short brands and normalizes display punctuation", () => {
  const categories = getAllCategories(1, "expense", { leavesOnly: true });
  const classify = (description: string) => {
    const r = categorizeRow({ kind: "expense", description, refund: false }, { categories });
    return categories.find((c) => c.id === r.categoryId)?.name ?? null;
  };
  for (const [text, target] of [
    ["רמי-לוי", "Groceries"],
    ["רמי־לוי תקשורת", "Mobile Phone"],
    ["קפה ג׳ו", "Coffee & Cafes"],
    ["חח״י", "Electricity"],
    ["חצי־חינם", "Groceries"],
    ["רב־קו", "Public Transport"],
    ["תן-ביס", "Food Delivery"],
    ["שׁוּפֶרְסַל", "Groceries"],
    ["חברת-החשמל", "Electricity"],
    ["רמי לוי-תקשורת", "Mobile Phone"],
    ["סלקום אנרג׳י", "Electricity"],
    ["סלקום טי וי", "Internet & TV"],
    ["פרטנר טי וי", "Internet & TV"],
    ["cellcom tv", "Internet & TV"],
    ["יס פלאנט", "Entertainment"],
    ["עמלת המרה AMAZON", "Bank Fees"],
    ["שופר סל", "Groceries"],
    ["AMZN MKTP US", "Shopping"],
    ["GOOGLE *ONE", "Subscriptions"],
    ["פז-גז", "Gas"],
    ["home center", "Home"],
    ["ace hardware", "Home"],
    ["אייס", "Home"],
    ["עצמלה", "Furniture"],
    ["הום סנטר", "Home"],
    ["we4g", "Mobile Phone"],
    ["KSP", "Electronics"],
    ["מכבידנט", "Dentist"],
  ])
    expect(classify(text), text).toBe(target);
  for (const text of [
    "ביט",
    "העברה",
    "PAYBOX",
    "פזורה",
    "דוד־אביב",
    "יסמין",
    "מקסים רסטורנט",
    "facebook",
    "spacecraft",
    "MYBBBSTORE",
    "xKSPx",
    "LIBRARY",
    "קפה מגדלור",
    "we4game",
    "GOOGLE *MUSIC",
  ])
    expect(classify(text), text).toBeNull();
});

it("prevents cross-service learning and protects explicit choices from approvals", () => {
  const cats = getAllCategories(1, "expense");
  const category = (name: string) => cats.find((c) => c.name === name)!.id;
  const a = "GOOGLE *ONE",
    b = "GOOGLE *MUSIC";
  expect(normalizeMerchant(a)).toBe("google");
  expect(normalizeMerchant(b)).toBe("google");
  recordMerchantCategory(1, a, category("Subscriptions"), "expense", "user");
  expect(lookupMerchantCategoriesBulk(1, [b]).has(b)).toBe(false);
  const name = "Synthetic Learner";
  recordMerchantCategory(1, name, category("Subscriptions"), "expense", "user");
  recordMerchantCategory(1, name, category("Streaming"), "expense", "approved-ai");
  expect(lookupMerchantCategoriesBulk(1, [name]).get(name)).toMatchObject({
    categoryId: category("Subscriptions"),
    source: "user",
  });
  recordMerchantCategory(1, name, category("Streaming"), "expense", "user");
  expect(lookupMerchantCategoriesBulk(1, [name]).get(name)?.categoryId).toBe(category("Streaming"));
});
it("counts generic descriptions separately on first pass, replay and teaching", () => {
  const db = getDb();
  const run = db
    .prepare(
      "INSERT INTO sync_runs (workspace_id,provider,started_at,status,scrape_from_date) VALUES (1,'cal',datetime('now'),'completed','2020-01-01')",
    )
    .run().lastInsertRowid;
  const add = db.prepare(`INSERT INTO transactions
(workspace_id,account_number,date,processed_date,original_amount,original_currency,charged_amount,charged_currency,description,type,status,provider,sync_run_id,dedup_hash,kind)
VALUES (1,'FIXTURE','2020-01-01','2020-01-01',-10,'ILS',-10,'ILS',?,'normal','completed','cal',?,?,'expense')`);
  const generic = ["העברה", "ביט", "PAYBOX", "הפקדה"];
  expect(generic.every((s) => isGeneric(s))).toBe(true);
  const data = [...generic, "שופרסל", "רב־קו", "ספק דוגמה סניף 12", "ספק דוגמה סניף 18"];
  data.forEach((s, i) => add.run(s, run, "mock-" + i));
  expect(categorizeWithStats(1)).toEqual({
    done: 2,
    sources: { generic: 4, unmatched: 2, memory: 0, dictionary: 2, pattern: 0 },
  });
  expect(categorizeWithStats(1)).toMatchObject({ done: 0, sources: { generic: 4, unmatched: 2 } });
  recordMerchantCategory(
    1,
    "ספק דוגמה סניף 10",
    getAllCategories(1, "expense").find((c) => c.name === "Groceries")!.id,
    "expense",
    "user",
  );
  expect(categorizeWithStats(1)).toMatchObject({
    done: 2,
    sources: { generic: 4, unmatched: 0, memory: 2 },
  });
});
