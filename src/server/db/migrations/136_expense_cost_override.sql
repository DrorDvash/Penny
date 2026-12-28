-- NULL inherits the cost type of each category, including split allocations.
ALTER TABLE transactions ADD COLUMN cost_type_override TEXT
  CHECK (cost_type_override IN ('fixed', 'variable', 'unplanned'));

-- The transaction kind can also change outside the edit sheet.
CREATE TRIGGER clear_nonexpense_cost_override AFTER UPDATE OF kind ON transactions
WHEN NEW.kind <> 'expense' AND NEW.cost_type_override IS NOT NULL
BEGIN
  UPDATE transactions SET cost_type_override = NULL WHERE id = NEW.id;
END;
