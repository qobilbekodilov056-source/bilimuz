-- Preserve already applied financial awards. Pending candidates require teacher approval.
ALTER TABLE tuition_prizes ADD COLUMN approved_at INTEGER;
ALTER TABLE tuition_prizes ADD COLUMN approved_by TEXT;
UPDATE tuition_prizes SET approved_at=COALESCE(applied_at,decided_at) WHERE status='applied';
