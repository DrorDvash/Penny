import "server-only";
import { scopedMatches } from "@/server/db/queries/merchant-groups";

import { categorizeRow } from "@/lib/import/categorize";
import { planCategorization } from "@/lib/import/categorize-policy";
import { getAppSettings } from "@/server/db/queries/settings";
import { getAllCategories } from "@/server/db/queries/categories";
import {
  batchSetNeedsReview,
  batchUpdateCategories,
  getTransactionsForCategorization,
  getUncategorizedIdsByKind,
} from "@/server/db/queries/transactions";
import { incrementMerchantHits, lookupMerchantCategoriesBulk } from "@/server/lib/merchant-memory";

/**
 * Categorizes without AI, on every sync: first what this household already taught (a merchant it
 * categorized before), then the built-in dictionary of Israeli merchants. Both go through the
 * same pure engine as the importer, so a renamed category keeps working through its stable key.
 * AI, when connected, only sees what is left.
 */
export function categorizeLocally(workspaceId: number): number {
  return categorizeWithStats(workspaceId).done;
}

export function categorizeWithStats(workspaceId: number) {
  const sources = { memory: 0, dictionary: 0, pattern: 0, generic: 0, unmatched: 0 };
  let done = 0;
  const mode = getAppSettings(workspaceId).categorizationMode;
  for (const kind of ["expense", "income"] as const) {
    const ids = getUncategorizedIdsByKind(workspaceId, kind);
    if (ids.length === 0) continue;
    const categories = getAllCategories(workspaceId, kind, { leavesOnly: true }).map(
      (category) => ({
        id: category.id,
        name: category.name,
        kind: category.kind,
        key: category.key,
      }),
    );
    const scoped = scopedMatches(workspaceId, ids);
    const txns = getTransactionsForCategorization(workspaceId, ids, scoped);
    sources.generic += ids.length - txns.length;
    const memory = lookupMerchantCategoriesBulk(
      workspaceId,
      txns.map((t) => t.description),
    );
    // A remembered parent category is still a human decision: keep it for memory resolution
    // without offering parents to the leaf-only suggestion sources.
    const allCategories = getAllCategories(workspaceId);
    const memoryCategories = [...categories];
    const known = new Set(categories.map((category) => category.id));
    for (const remembered of memory.values()) {
      if (known.has(remembered.categoryId)) continue;
      const parent = allCategories.find((category) => category.id === remembered.categoryId);
      if (!parent || parent.kind !== kind) continue;
      memoryCategories.push({
        id: parent.id,
        name: parent.name,
        kind: parent.kind,
        key: parent.key,
      });
      known.add(parent.id);
    }
    const updates: {
      id: number;
      categoryId: number;
      origin: string;
      confidence: number;
      reasons: unknown;
    }[] = [];
    const reviewFlags: { id: number; needsReview: boolean }[] = [];
    const learned: string[] = [];
    for (const t of txns) {
      const remembered = scoped.get(t.id) ?? memory.get(t.description);
      const decision = categorizeRow(
        {
          description: t.description,
          kind,
          refund: false,
          scopedMemory: scoped.has(t.id),
          memory: remembered && remembered.kind === kind ? remembered : null,
        },
        { categories, memoryCategories },
      );
      const plan = planCategorization(decision, mode);
      if (plan.categoryId == null) {
        sources.unmatched++;
        continue;
      }
      if (
        decision.source === "memory" ||
        decision.source === "dictionary" ||
        decision.source === "pattern"
      )
        sources[decision.source]++;
      const reasons = plan.needsReview
        ? [...decision.reasons, { code: "suggestedForReview" as const }]
        : decision.reasons;
      updates.push({
        id: t.id,
        categoryId: plan.categoryId,
        origin: decision.source,
        confidence: decision.confidence,
        reasons,
      });
      reviewFlags.push({ id: t.id, needsReview: plan.needsReview });
      if (decision.source === "memory" && remembered) learned.push(remembered.merchantKey);
    }
    if (updates.length === 0) continue;
    batchUpdateCategories(workspaceId, updates);
    // Matching a category cannot clear an existing FX or possible-duplicate review.
    batchSetNeedsReview(
      workspaceId,
      reviewFlags.filter((flag) => flag.needsReview),
    );
    if (learned.length) incrementMerchantHits(workspaceId, learned);
    done += updates.length;
  }
  return { done, sources };
}
