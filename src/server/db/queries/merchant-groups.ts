import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { isGeneric } from "@/lib/import/generic";
import { getDb } from "@/server/db";
import { ApiError } from "@/server/lib/api-error";
import { isGeneric as customGeneric, listGenericPatterns } from "@/server/lib/generic-descriptions";
import { lookupMerchantCategoriesBulk } from "@/server/lib/merchant-memory";
import { normalizeMerchant } from "@/lib/merchant-normalize";
import {
  bankNarrative,
  specificity,
  literal,
  priority,
  selectionPlan,
  type MatchMode,
  type Selection,
} from "@/lib/merchant-selection";
import { getAllCategories } from "./categories";

import { rowCurrency } from "@/lib/transaction-period";
import { parseMoneyToMinor } from "@/lib/money-contract";
type Kind = "income" | "expense";
export type MerchantRow = Row;
type Row = {
  id: number;
  account: number;
  credential: number | null;
  provider: string;
  label: string;
  description: string;
  kind: Kind;
  date: string;
  revision: string;
  review: number;
  memo: string | null;
  chargedCurrency: string | null;
  originalCurrency: string | null;
  chargedAmount: number;
  category: number | null;
  source: string | null;
  origin: string;
  reasons: string | null;
  confidence: number | null;
  ai: number | null;
};

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Uppercase namespace cannot be produced by the lowercasing merchant normalizers.
// Account, connection and direction stay distinct even for identical descriptions.
function exactKey(row: Row) {
  return (
    "FFEXACT#" + digest([row.account, row.credential, row.provider, row.kind, row.description])
  );
}

function conflict(): never {
  throw new ApiError("Selection changed. Refresh and try again.", 409, "conflict");
}

// Workspace rules are shared. Never expose private or totals-only sources here,
// including to the server administrator. Recheck all rows on apply and undo.
export function sharedMerchantRows(ws: number, ids?: number[], undo = false): Row[] {
  const custom = listGenericPatterns(ws);
  const result = getDb()
    .prepare(
      `
   SELECT t.id,t.account_id AS account,t.credential_id AS credential,t.provider,
     coalesce(nullif(n.value,''),nullif(b.label,''),t.provider) ||
       CASE WHEN length(a.number)>=4 THEN ' · ' || substr(a.number,-4) ELSE '' END AS label,
     t.memo,t.charged_currency AS chargedCurrency,t.original_currency AS originalCurrency,t.charged_amount AS chargedAmount,t.description,t.kind,t.date,t.updated_at AS revision,t.needs_review AS review,
     t.category_id AS category,t.category_source AS source,t.category_origin AS origin,
     t.category_reasons_json AS reasons,t.category_confidence AS confidence,t.ai_confidence AS ai
   FROM transactions t
   JOIN accounts a ON a.workspace_id=t.workspace_id AND a.id=t.account_id
   LEFT JOIN workspace_settings n ON n.workspace_id=a.workspace_id AND n.key='transaction_card_name:' || a.id
   LEFT JOIN account_shares s ON s.workspace_id=a.workspace_id AND s.account_id=a.id
   LEFT JOIN bank_credentials b ON b.id=t.credential_id AND b.workspace_id=t.workspace_id
   WHERE t.workspace_id=? AND (s.id IS NULL OR s.visibility='shared')
     AND (t.credential_id IS NULL OR b.credential_visibility='shared')
     AND t.status='completed' AND t.deleted_at IS NULL AND t.is_excluded=0
     AND t.kind IN ('expense','income') AND t.flow_type=t.kind
     AND t.transfer_pair_id IS NULL AND t.linked_txn_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM transaction_allocations x WHERE x.transaction_id=t.id)
     ${undo ? "" : "AND t.category_id IS NULL AND t.category_source IS NOT 'user'"}
     ${ids ? "AND t.id IN (SELECT value FROM json_each(?))" : ""}
   ORDER BY t.date DESC,t.id DESC`,
    )
    .all(ws, ...(ids ? [JSON.stringify(ids)] : [])) as Row[];
  return result.filter(
    (r) =>
      (!isGeneric(r.description) || bankNarrative(r.description)) &&
      !customGeneric(r.description, custom),
  );
}

function mappings(ws: number) {
  const items = getDb()
    .prepare(
      "SELECT id,merchant_key AS key, category_id AS category, kind FROM merchant_categories WHERE workspace_id=? AND merchant_key GLOB 'FFEXACT#*'",
    )
    .all(ws) as { id: number; key: string; category: number; kind: Kind }[];
  // Keep the cutoff out of the lookup key so a future-only choice cannot
  // be duplicated or silently superseded by a later overlapping import.
  return new Map(
    items.map((m) => {
      const [base, cutoff] = m.key.split("@");
      return [base, { ...m, afterId: Number(cutoff ?? 0) }] as const;
    }),
  );
}

type Mapping = ReturnType<typeof mappings> extends Map<string, infer M> ? M : never;
export function sourceId(row: Row) {
  return digest([row.account, row.credential, row.provider]);
}

export function identity(description: string) {
  const key = normalizeMerchant(description);
  // Broad processor aliases must not collapse unrelated products.
  return digest(
    !key || ["google", "apple", "amazon", "paypal"].includes(key) ? literal(description) : key,
  );
}

function ruleKey(local: string | null, kind: Kind, mode: MatchMode, value: string) {
  return [
    "FFEXACT#2",
    kind,
    local ?? "*",
    mode,
    mode === "contains"
      ? Buffer.from(literal(value)).toString("base64url")
      : mode === "merchant"
        ? identity(value)
        : digest(value),
  ].join(":");
}

export function bulkRuleKey(kind: string, value: string) {
  if (
    (kind !== "expense" && kind !== "income") ||
    bankNarrative(value) ||
    isGeneric(value) ||
    !normalizeMerchant(value)
  )
    return "";
  return ruleKey(null, kind, "merchant", value);
}
// Conditions are derived from the authorized source row, never from client amounts or memo text.
export function amounts(r: Row) {
  const currency = rowCurrency(r);
  if (currency === "XXX" || currency.length !== 3) return "";
  try {
    return currency + ":" + parseMoneyToMinor(String(r.chargedAmount));
  } catch {
    return "";
  }
}
function criteria(r: Row, opts: Pick<Selection, "matchMemo" | "matchAmount">) {
  const memo = literal(r.memo ?? "");
  const amount = amounts(r);
  return (
    (opts.matchMemo && memo ? ".m" + digest(memo) : "") +
    (opts.matchAmount && amount ? ".a" + digest(amount) : "")
  );
}
function flags(key: string) {
  return { matchMemo: key.includes(".m"), matchAmount: key.includes(".a") };
}
function matchingRules(saved: Map<string, Mapping>) {
  const conditioned = new Map<string, Mapping[]>();
  for (const [key, value] of saved) {
    const base = key.split(".")[0];
    if (base === key) continue;
    const list = conditioned.get(base) ?? [];
    list.push(value);
    conditioned.set(base, list);
  }
  const partial = [...saved.values()]
    .filter((m) => m.key.includes(":contains:"))
    .map((m) => {
      const parts = m.key.split(/[.@]/)[0].split(":");
      return { m, scope: parts[2], text: Buffer.from(parts[4] ?? "", "base64url").toString() };
    });
  return (row: Row) => {
    const hits: { entry: Mapping; rank: number; local: boolean; mode: MatchMode; text: string }[] =
      [];
    const source = sourceId(row);
    function add(entry: Mapping | undefined, local: boolean, mode: MatchMode, text = "") {
      if (!entry || entry.kind !== row.kind) return;
      const opts = flags(entry.key);
      const suffix = entry.key.split("@")[0].split(".").slice(1);
      if (suffix.length && criteria(row, opts) !== "." + suffix.join(".")) return;
      hits.push({
        entry,
        rank: priority(local, mode, text) + specificity(opts),
        local,
        mode,
        text,
      });
    }
    add(saved.get(exactKey(row)), true, "exact");
    for (const scope of [source, null]) {
      for (const mode of ["exact", "merchant"] as const) {
        const base = ruleKey(scope, row.kind, mode, row.description);
        add(saved.get(base), !!scope, mode);
        for (const rule of conditioned.get(base) ?? []) add(rule, !!scope, mode);
      }
    }
    for (const { m, scope, text } of partial)
      if (text && (scope === "*" || scope === source) && literal(row.description).includes(text))
        add(m, scope !== "*", "contains", text);
    return hits.sort((a, b) => b.rank - a.rank || b.entry.id - a.entry.id);
  };
}

export function scopedMatches(ws: number, ids: number[]) {
  const saved = mappings(ws),
    match = matchingRules(saved);
  const hits = new Map<number, { categoryId: number; merchantKey: string; kind: Kind }>();
  if (saved.size && ids.length)
    for (const row of sharedMerchantRows(ws, ids)) {
      const entry = match(row).find(
        ({ entry }) => !bankNarrative(row.description) || specificity(flags(entry.key)) > 0,
      )?.entry;
      if (entry && row.id > entry.afterId)
        hits.set(row.id, { categoryId: entry.category, merchantKey: entry.key, kind: row.kind });
    }
  return hits;
}

function learnedGroups(ws: number, saved: Map<string, Mapping>, visible?: Row[]) {
  const result = new Map<
    string,
    {
      revision: string;
      description: string;
      kind: Kind;
      label: string | null;
      category: number;
      matchMemo: boolean;
      matchAmount: boolean;
      mode: MatchMode;
    }
  >();
  const match = matchingRules(saved);
  const shared = visible ?? sharedMerchantRows(ws, undefined, true);
  const legacy = lookupMerchantCategoriesBulk(
    ws,
    shared.map((r) => r.description),
  );
  for (const row of shared) {
    const old = legacy.get(row.description);
    if (old?.source === "user" && old.kind === row.kind && !result.has(old.merchantKey)) {
      result.set(old.merchantKey, {
        revision: digest([ws, old.merchantKey, old.categoryId, old.kind]),
        description: row.description,
        kind: row.kind,
        label: null,
        category: old.categoryId,
        mode: "merchant",
        matchMemo: false,
        matchAmount: false,
      });
    }
    if (!saved.size) continue;
    for (const { entry, local, mode, text } of match(row)) {
      if (!result.has(entry.key))
        result.set(entry.key, {
          revision: digest([ws, entry.key, entry.category, entry.id]),
          ...flags(entry.key),
          description: text || row.description,
          kind: row.kind,
          label: local ? row.label : null,
          category: entry.category,
          mode,
        });
    }
  }
  // Keep unmatched rules removable without revealing a formerly shared source.
  for (const entry of saved.values())
    if (!result.has(entry.key)) {
      const parts = entry.key.split(":");
      result.set(entry.key, {
        revision: digest([ws, entry.key, entry.category, entry.id]),
        description: "",
        label: null,
        kind: entry.kind,
        category: entry.category,
        mode: (parts[3] as MatchMode) ?? "exact",
        ...flags(entry.key),
      });
    }
  return result;
}

export function forgetGroup(ws: number, revision: string) {
  const db = getDb();
  return db
    .transaction(() => {
      const found = [...learnedGroups(ws, mappings(ws))].find(([, g]) => g.revision === revision);
      if (!found) return conflict();
      db.prepare("DELETE FROM merchant_categories WHERE workspace_id=? AND merchant_key=?").run(
        ws,
        found[0],
      );
      return { ok: true };
    })
    .immediate();
}

function open(row: Row) {
  return row.category === null && row.source !== "user";
}
function automatic(row: Row) {
  return (
    row.category !== null &&
    row.source === "ai" &&
    ["dictionary", "pattern", "memory", "ai", "none"].includes(row.origin)
  );
}

function inventory(ws: number, transactionId?: number) {
  const categories = getAllCategories(ws, undefined, { leavesOnly: true }).map(
    ({ id, name, kind }) => ({ id, name, kind }),
  );
  const visible = sharedMerchantRows(ws, undefined, true);
  const saved = mappings(ws),
    match = matchingRules(saved);
  const learned = [...learnedGroups(ws, saved, visible).values()];
  const picked = visible.find((r) => r.id === transactionId);
  const memo = picked ? literal(picked.memo ?? "") : "";
  const amount = picked ? amounts(picked) : "";
  const eligibility = (r: Row) => ({
    rank: match(r)[0]?.rank ?? 0,
    sameMemo: !!memo && literal(r.memo ?? "") === memo,
    sameAmount: !!amount && amounts(r) === amount,
  });
  const buckets = new Map<string, Row[]>();
  for (const r of visible) {
    if (!picked && (isGeneric(r.description) || bankNarrative(r.description))) continue;
    // Split only by eligibility, never by unrelated senders or amounts.
    const key = digest([exactKey(r), eligibility(r)]);
    const bucket = buckets.get(key) ?? [];
    bucket.push(r);
    buckets.set(key, bucket);
  }
  const byRevision = new Map<string, Row[]>();
  const all = [...buckets.values()]
    .map((items) => {
      const r = items[0];
      const revision = digest([ws, items]);
      byRevision.set(revision, items);
      return {
        revision,
        sourceId: sourceId(r),
        identity: identity(r.description),
        sensitive: bankNarrative(r.description),
        ...eligibility(r),
        description: r.description,
        kind: r.kind,
        label: r.label,
        picked: items.some((i) => i.id === transactionId),
        count: items.filter((i) => i.id !== transactionId && open(i)).length,
        automatic: items.filter((i) => i.id !== transactionId && automatic(i)).length,
        first: items[items.length - 1].date,
        last: r.date,
      };
    })
    .sort((a, b) => b.count - a.count);
  const version = digest([ws, transactionId, all, categories, learned]);
  return {
    byRevision,
    all,
    saved,
    view: {
      version,
      categories,
      learned,
      groups: all.filter((g) => g.count),
      others: all.filter((g) => !g.count),
    },
  };
}

export function merchantPreview(ws: number, transactionId?: number) {
  const { view, all } = inventory(ws, transactionId);
  if (transactionId && !all.some((g) => g.picked))
    throw new ApiError("Group unavailable", 404, "not_found");
  return view;
}

type Snapshot = {
  actor: number;
  guard: number[];
  before: Pick<
    Row,
    "category" | "id" | "source" | "origin" | "reasons" | "confidence" | "ai" | "review"
  >[];
  after: string;
  learned: { id: number; key: string }[];
  category: number;
};

export function applyMerchantGroup(
  ws: number,
  actor: number,
  revision: string,
  category: number,
  remember: boolean,
  selection?: Selection,
) {
  const db = getDb();
  return db
    .transaction(() => {
      const { byRevision, all, saved, view } = inventory(ws, selection?.transactionId);
      const anchor = all.find((g) => g.revision === revision);
      if (
        !anchor ||
        (selection?.transactionId && !anchor.picked) ||
        !view.categories.some((c) => c.kind === anchor.kind && c.id === category)
      )
        return conflict();
      const opts: Selection = selection ?? {
        version: view.version,
        scope: "current",
        mode: "exact",
        sources: [],
        text: "",
        past: true,
        automatic: false,
      };
      if (opts.version !== view.version || (!selection && !anchor.count)) return conflict();
      const plan = selectionPlan(all, anchor, opts);
      if (
        !plan.valid ||
        (anchor.sensitive &&
          (remember || opts.past || opts.automatic) &&
          !opts.matchMemo &&
          !opts.matchAmount)
      )
        return conflict();
      const items = plan.selected
        .flatMap((g) => byRevision.get(g.revision)!)
        .filter((r) => (opts.past && open(r)) || (opts.automatic && automatic(r)));
      if (opts.transactionId) {
        // A single explicit correction is independent of the optional historical matches.
        const picked = byRevision.get(revision)?.find((r) => r.id === opts.transactionId);
        if (!picked) return conflict();
        if (!items.includes(picked)) items.push(picked);
      }
      const learned: Snapshot["learned"] = [];
      const guard = new Set<number>();
      if (remember) {
        // Use insertion order, not bank dates. A replay of an existing purchase
        // must not opt it into a choice made only for future imports.
        const cutoff = opts.past
          ? 0
          : (
              db
                .prepare(
                  "SELECT coalesce(max(id),0) AS last FROM transactions WHERE workspace_id=?",
                )
                .get(ws) as { last: number }
            ).last;
        for (const source of plan.accounts ?? [null]) {
          const ref = plan.matches.find((g) => source === null || g.sourceId === source);
          if (!ref) return conflict();
          guard.add(byRevision.get(ref.revision)![0].id);
          const base = ruleKey(
            source,
            anchor.kind,
            opts.mode,
            opts.mode === "contains" ? opts.text : anchor.description,
          );
          const qualified = base + criteria(byRevision.get(revision)![0], opts);
          const key = cutoff ? qualified + "@" + cutoff : qualified;
          const previous = saved.get(qualified);
          if (previous) {
            if (previous.category !== category)
              throw new ApiError("Conflicting saved choice", 409, "saved_choice");
            continue;
          }
          const inserted = db
            .prepare(
              "INSERT INTO merchant_categories(workspace_id,merchant_key,category_id,kind,source) VALUES(?,?,?,?,'user')",
            )
            .run(ws, key, category, anchor.kind);
          learned.push({ id: Number(inserted.lastInsertRowid), key });
        }
      }
      if (!items.length && !learned.length) return conflict();
      const update =
        db.prepare(`UPDATE transactions SET category_id=?,category_source='user',category_origin='user',needs_review=0,
   category_reasons_json=NULL,category_confidence=NULL,ai_confidence=NULL,updated_at=strftime('%Y-%m-%d %H:%M:%f','now')
   WHERE workspace_id=? AND id=? AND category_id IS ? AND (category_source IS NOT 'user' OR id=?)`);
      for (const item of items)
        if (
          update.run(category, ws, item.id, item.category, opts.transactionId ?? null).changes !== 1
        )
          conflict();
      const token = "merchant-" + randomUUID();
      const after = sharedMerchantRows(
        ws,
        items.map((r) => r.id),
        true,
      );
      if (after.length !== items.length) conflict();
      const snapshot: Snapshot = {
        actor,
        guard: [...guard],
        before: items.map(({ id, category, source, origin, reasons, confidence, ai, review }) => ({
          review,
          id,
          category,
          source,
          origin,
          reasons,
          confidence,
          ai,
        })),
        after: digest(after),
        learned,
        category,
      };
      db.prepare(
        "DELETE FROM reconcile_undo WHERE workspace_id=? AND token LIKE 'merchant-%' AND created_at<datetime('now','-1 day')",
      ).run(ws);
      db.prepare("INSERT INTO reconcile_undo(token,workspace_id,before_json) VALUES(?,?,?)").run(
        token,
        ws,
        JSON.stringify(snapshot),
      );
      return { token, count: items.length };
    })
    .immediate();
}

export function undoMerchantGroup(ws: number, actor: number, token: string) {
  const db = getDb();
  return db
    .transaction(() => {
      const saved = db
        .prepare(
          "SELECT before_json AS data FROM reconcile_undo WHERE workspace_id=? AND token=? AND token LIKE 'merchant-%' AND created_at>=datetime('now','-1 day')",
        )
        .get(ws, token) as { data: string } | undefined;
      if (!saved) return conflict();
      const snap = JSON.parse(saved.data) as Snapshot;
      if (
        snap.actor !== actor ||
        sharedMerchantRows(ws, snap.guard, true).length !== snap.guard.length ||
        digest(
          sharedMerchantRows(
            ws,
            snap.before.map((r) => r.id),
            true,
          ),
        ) !== snap.after
      )
        conflict();
      const restore =
        db.prepare(`UPDATE transactions SET category_id=?,category_source=?,category_origin=?,category_reasons_json=?,
    category_confidence=?,ai_confidence=?,needs_review=coalesce(?,needs_review),updated_at=datetime('now') WHERE id=? AND workspace_id=? AND category_id=? AND category_source='user'`);
      for (const r of snap.before)
        if (
          restore.run(
            r.category,
            r.source,
            r.origin,
            r.reasons,
            r.confidence,
            r.ai,
            r.review ?? null,
            r.id,
            ws,
            snap.category,
          ).changes !== 1
        )
          conflict();
      for (const learned of snap.learned)
        db.prepare(
          "DELETE FROM merchant_categories WHERE workspace_id=? AND merchant_key=? AND category_id=? AND id=?",
        ).run(ws, learned.key, snap.category, learned.id);
      db.prepare("DELETE FROM reconcile_undo WHERE workspace_id=? AND token=?").run(ws, token);
      return { count: snap.before.length };
    })
    .immediate();
}
