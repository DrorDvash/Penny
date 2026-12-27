-- Keep the 056 view contract. SQLite ROUND(-0.015, 2) can produce -0.01.
-- Recover the stored two-decimal magnitude first, then allocate in integer
-- minor units, half away from zero for each part, just like transactionTotals.
-- Only the final display conversion uses the original major-unit interface.
DROP VIEW category_transactions;
CREATE VIEW category_transactions AS
SELECT t.id,t.workspace_id,t.account_number,t.date,t.processed_date,t.original_amount,t.original_currency,
 CASE WHEN a.transaction_id IS NULL THEN t.charged_amount ELSE -a.amount_cents / 100.0 END AS charged_amount,
 CASE
   WHEN t.business_share_pct = 0 THEN
     CASE WHEN a.transaction_id IS NULL THEN t.charged_amount ELSE -a.amount_cents / 100.0 END
   ELSE
     (CASE WHEN a.transaction_id IS NOT NULL OR t.charged_amount < 0 THEN -1 ELSE 1 END) *
     ((COALESCE(a.amount_cents, CAST(REPLACE(printf('%.2f',abs(t.charged_amount)),'.','') AS INTEGER))
       * (100 - t.business_share_pct) + 50) / 100) / 100.0
 END AS personal_amount,
 t.charged_currency,t.description,t.memo,t.type,t.status,t.identifier,t.installment_number,t.installment_total,
 CASE WHEN a.transaction_id IS NULL THEN t.category_id ELSE a.category_id END AS category_id,t.category_source,t.provider,t.sync_run_id,t.dedup_hash,t.dedup_sequence,
 t.kind,t.needs_review,t.created_at,t.updated_at,t.ai_confidence,t.is_excluded,t.credential_id,t.owner
FROM transactions t LEFT JOIN transaction_allocations a ON a.transaction_id=t.id AND t.kind='expense';

-- Share the same household lines across Home and Overview. v_cash_rows
-- remains the gross bank movement view for cash-balance callers.
CREATE VIEW v_household_rows AS
SELECT transaction_id,workspace_id,account_number,date,category_id,owner,
       'expense' AS kind,CAST(REPLACE(printf('%.2f',personal_amount),'.','') AS INTEGER) AS minor
FROM v_spend_rows
UNION ALL
SELECT transaction_id,workspace_id,account_number,date,category_id,owner,
       'income',CAST(REPLACE(printf('%.2f',personal_amount),'.','') AS INTEGER)
FROM v_income_rows;
