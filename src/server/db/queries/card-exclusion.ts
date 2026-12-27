export const prefix = "connection_card:";
export function hiddenByCard(table: "t" | "transactions") {
  return `EXISTS (
 SELECT 1 FROM workspace_settings w WHERE w.workspace_id=${table}.workspace_id
 AND w.key='${prefix}' || ${table}.credential_id || ':' || ${table}.account_id
 AND CASE WHEN json_valid(w.value) THEN json_extract(w.value,'$.hidden') END=1
)`;
}
export const visibleCardRows = `(t.is_excluded=0 OR (t.is_excluded=1 AND NOT ${hiddenByCard("t")}))`;
// Removing an individual exclusion must still respect the card policy.
export const individualExclusion = `CASE WHEN ?=1 THEN 1 WHEN ${hiddenByCard("transactions")} THEN 2 ELSE 0 END`;
