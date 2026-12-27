-- Read existing symbols without rewriting source evidence or deduplication keys.
-- Charged units win. Fall back to original units only if the charge unit is missing.
CREATE VIEW v_ils_aliases(code) AS
VALUES ('ILS'), ('NIS'), ('₪'), ('ש"ח'), ('ש״ח'), ('שח'), ('שקל'), ('שקלים');

-- The normalized spend view gains the columns every report needs, so screens stop reaching into
-- `transactions` and losing the deleted / foreign-currency / refund / business-share rules.
-- Column order keeps the existing names first; SELECTs by name are unaffected.
DROP VIEW IF EXISTS v_spend_rows;
CREATE VIEW v_spend_rows AS
SELECT
  ct.workspace_id AS workspace_id,
  ct.id AS transaction_id,
  ct.account_number AS account_number,
  ct.date AS date,
  ct.provider AS provider,
  CASE WHEN t.flow_type = 'refund'
       THEN COALESCE(
         (SELECT a.category_id FROM transaction_allocations a
          WHERE a.transaction_id = p.id ORDER BY a.amount_cents DESC LIMIT 1),
         p.category_id,
         ct.category_id)
       ELSE ct.category_id END AS category_id,
  ct.personal_amount AS personal_amount,
  -ct.personal_amount AS spend,
  ct.description AS description,
  ct.owner AS owner,
  ct.charged_amount AS charged_amount,
  ct.kind AS kind,
  t.flow_type AS flow_type,
  ct.credential_id AS credential_id,
  t.merchant_key AS merchant_key
FROM category_transactions ct
JOIN transactions t ON t.id = ct.id
LEFT JOIN transactions p ON p.id = t.linked_txn_id
WHERE ct.status = 'completed'
  AND ct.is_excluded = 0
  AND t.deleted_at IS NULL
  AND p.deleted_at IS NULL
  AND t.flow_type IN ('expense','refund','loan_repayment','fee')
  AND ct.charged_amount <> 0
  AND COALESCE(NULLIF(UPPER(TRIM(ct.charged_currency, char(9,10,13,32,160,8206,8207))), ''), NULLIF(UPPER(TRIM(ct.original_currency, char(9,10,13,32,160,8206,8207))), '')) IN (SELECT code FROM v_ils_aliases);

-- Income has the same deleted / foreign-currency / business-share rules as spending. Refunds are
-- deliberately absent: a refund is negative spending, never income.
DROP VIEW IF EXISTS v_income_rows;
CREATE VIEW v_income_rows AS
SELECT
  ct.workspace_id AS workspace_id,
  ct.id AS transaction_id,
  ct.account_number AS account_number,
  ct.date AS date,
  ct.provider AS provider,
  ct.category_id AS category_id,
  ct.personal_amount AS personal_amount,
  ct.description AS description,
  ct.owner AS owner,
  ct.charged_amount AS charged_amount,
  ct.credential_id AS credential_id,
  t.merchant_key AS merchant_key
FROM category_transactions ct
JOIN transactions t ON t.id = ct.id
WHERE ct.status = 'completed'
  AND ct.is_excluded = 0
  AND t.deleted_at IS NULL
  AND t.flow_type = 'income'
  AND ct.charged_amount <> 0
  AND COALESCE(NULLIF(UPPER(TRIM(ct.charged_currency, char(9,10,13,32,160,8206,8207))), ''), NULLIF(UPPER(TRIM(ct.original_currency, char(9,10,13,32,160,8206,8207))), '')) IN (SELECT code FROM v_ils_aliases);


DROP VIEW IF EXISTS v_cash_rows;
CREATE VIEW v_cash_rows AS
SELECT
  id AS transaction_id,
  workspace_id,
  account_number,
  date,
  provider,
  kind,
  flow_type,
  charged_amount,
  CASE WHEN flow_type IN ('transfer_internal','loan_drawdown') THEN 0 ELSE charged_amount END AS cash_amount
FROM transactions
WHERE status = 'completed'
  AND is_excluded = 0
  AND deleted_at IS NULL
  AND COALESCE(NULLIF(UPPER(TRIM(charged_currency, char(9,10,13,32,160,8206,8207))), ''), NULLIF(UPPER(TRIM(original_currency, char(9,10,13,32,160,8206,8207))), '')) IN (SELECT code FROM v_ils_aliases);
