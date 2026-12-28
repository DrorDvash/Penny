import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { israelToday } from "@/lib/dates";
import { bankNarrative } from "@/lib/merchant-selection";
import type { CostType } from "@/lib/types";
import { ApiError } from "@/server/lib/api-error";
import { getDb } from "@/server/db";
import {
  digest,
  sourceId,
  identity,
  amounts,
  sharedMerchantRows,
  type MerchantRow,
} from "./merchant-groups";
import { setWorkspaceSetting } from "./settings";

const prefix = "expense-cost:";
const choice = z
  .object({
    version: z.string().regex(/^[0-9a-f]{64}$/),
    amount: z.boolean(),
    current: z.boolean(),
  })
  .strict();
const record = choice.omit({ version: true }).extend({
  id: z.number().int().positive(),
  cost: z.enum(["fixed", "variable", "unplanned"]),
  since: z.string().date(),
  nonce: z.string().uuid(),
});
type Rule = z.infer<typeof record>;

function eligible(row: MerchantRow) {
  return (
    row.kind === "expense" &&
    row.chargedAmount < 0 &&
    !bankNarrative(row.description) &&
    row.description.trim() !== ""
  );
}
function key(row: MerchantRow, criteria: Pick<Rule, "current" | "amount">) {
  return (
    prefix +
    digest([
      identity(row.description),
      criteria.current ? sourceId(row) : null,
      criteria.amount ? amounts(row) : null,
    ])
  );
}
function saved(ws: number) {
  const entries = getDb()
    .prepare(
      "SELECT key,value FROM workspace_settings WHERE workspace_id=? AND key GLOB 'expense-cost:*'",
    )
    .all(ws) as { key: string; value: string }[];
  return entries.flatMap(({ key, value }) => {
    try {
      const parsed = record.safeParse(JSON.parse(value));
      return parsed.success ? [{ key, rule: parsed.data, revision: digest([key, value]) }] : [];
    } catch {
      return [];
    }
  });
}

// A shared rule is valid only while its evidence is still accessible and matches the stored key.
export function visibleCostRules(ws: number) {
  const rules = saved(ws);
  if (!rules.length) return [];
  const anchors = new Map(
    sharedMerchantRows(
      ws,
      rules.map((x) => x.rule.id),
      true,
    ).map((row) => [row.id, row]),
  );
  return rules.flatMap(({ key: stored, rule, revision }) => {
    const row = anchors.get(rule.id);
    if (!row || !eligible(row) || key(row, rule) !== stored) return [];
    return [{ key: stored, revision, rule, row }];
  });
}
export function listCostRules(ws: number) {
  return visibleCostRules(ws).map(({ row, rule, revision }) => ({
    revision,
    cost: rule.cost,
    description: row.description,
    label: rule.current ? row.label : null,
    amount: rule.amount ? amounts(row) : null,
  }));
}
export function forgetCostRule(ws: number, revision: string) {
  const target = visibleCostRules(ws).find((item) => item.revision === revision);
  if (!target) throw new ApiError("Rule changed", 409, "conflict");
  getDb()
    .prepare("DELETE FROM workspace_settings WHERE workspace_id=? AND key=?")
    .run(ws, target.key);
  return { ok: true };
}
function preview(ws: number, row: MerchantRow) {
  const keys = [true, false].flatMap((current) =>
    [true, false].map((amount) => key(row, { amount, current })),
  );
  const revisions = saved(ws)
    .filter((r) => keys.includes(r.key))
    .map((r) => r.revision)
    .sort();
  return {
    version: digest([ws, row.id, row.description, amounts(row), sourceId(row), revisions]),
    amount: !!amounts(row),
  };
}
export function costPreview(ws: number, id: number) {
  const [row] = sharedMerchantRows(ws, [id], true);
  return row && eligible(row) ? preview(ws, row) : null;
}
export function rememberCost(
  ws: number,
  id: number,
  cost: CostType | null | undefined,
  raw: unknown,
) {
  const match = choice.safeParse(raw);
  if (!cost || !match.success) throw new ApiError("Invalid expense rule", 400, "bad_input");
  const [row] = sharedMerchantRows(ws, [id], true);
  const { amount, current, version } = match.data;
  if (!row || !eligible(row) || (amount && !amounts(row)) || preview(ws, row).version !== version)
    throw new ApiError("Expense changed. Refresh and retry.", 409, "conflict");
  const setting = key(row, match.data);
  if (
    saved(ws).some((r) => r.key === setting) &&
    !visibleCostRules(ws).some((r) => r.key === setting)
  )
    throw new ApiError("Rule unavailable", 409, "conflict");
  setWorkspaceSetting(
    ws,
    setting,
    JSON.stringify({ id, cost, amount, current, since: israelToday(), nonce: randomUUID() }),
  );
}

// Both calls run inside the writer's transaction. Replays never reclassify an
// existing posted purchase, even if the user cleared its previous override.
export function beginCostBatch(ws: number, pending = false) {
  const active = visibleCostRules(ws);
  if (!active.length) return () => {};
  const db = getDb();
  const rules = new Map(active.map((r) => [r.key, r.rule]));
  const last = db.prepare("SELECT COALESCE(MAX(id),0) FROM transactions").pluck().get() as number;
  const holds = pending
    ? db
        .prepare("SELECT id FROM transactions WHERE workspace_id=? AND status='pending'")
        .pluck()
        .all(ws)
    : [];
  return () => {
    const ids = db
      .prepare(
        "SELECT id FROM transactions WHERE workspace_id=? AND (id>? OR id IN (SELECT value FROM json_each(?))) AND status='completed' AND cost_type_override IS NULL",
      )
      .pluck()
      .all(ws, last, JSON.stringify(holds)) as number[];
    if (!ids.length) return;
    const update = db.prepare(
      "UPDATE transactions SET cost_type_override=? WHERE workspace_id=? AND id=? AND cost_type_override IS NULL",
    );
    for (const row of sharedMerchantRows(ws, ids, true)) {
      if (!eligible(row)) continue;
      const find = (current: boolean, amount: boolean) => rules.get(key(row, { current, amount }));
      const rule = find(true, true) ?? find(true, false) ?? find(false, true) ?? find(false, false);
      if (rule && row.date.slice(0, 10) >= rule.since) update.run(rule.cost, ws, row.id);
    }
  };
}
