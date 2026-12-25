-- Telegram finance delegation. No existing invoice is changed.
CREATE TABLE IF NOT EXISTS academy_finance_staff(
 tenant_id TEXT NOT NULL, telegram_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN('invited','active','revoked')),
 invite_hash TEXT, invite_expires INTEGER, created_at INTEGER NOT NULL,
 activated_at INTEGER, revoked_at INTEGER, invited_by TEXT NOT NULL,
 PRIMARY KEY(tenant_id,telegram_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_finance_single_staff ON academy_finance_staff(tenant_id) WHERE status IN('invited','active');
CREATE TABLE IF NOT EXISTS academy_finance_intents(
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, actor_telegram_id TEXT NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN('invite','revoke','payment','payment_reversal','deposit','return','bank_reversal','bonus','bonus_reversal')),
 payload_json TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','used','cancelled')),
 PRIMARY KEY(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS academy_finance_intents_actor ON academy_finance_intents(tenant_id,actor_telegram_id,created_at);
CREATE TABLE IF NOT EXISTS academy_finance_receipts(
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, student_id TEXT NOT NULL, student_name TEXT NOT NULL,
 billing_month TEXT NOT NULL CHECK(billing_month>='2027-01'),
 kind TEXT NOT NULL CHECK(kind IN('payment','payment_reversal')),
 amount_uzs INTEGER NOT NULL CHECK(amount_uzs BETWEEN 1 AND 1000000000),
 before_paid INTEGER NOT NULL, after_paid INTEGER NOT NULL, expected_uzs INTEGER NOT NULL, invoice_revision INTEGER NOT NULL,
 actor_telegram_id TEXT NOT NULL, collector_telegram_id TEXT NOT NULL, delegated_owner_user_id TEXT NOT NULL,
 original_id TEXT, reference TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id),
 CHECK((kind='payment' AND original_id IS NULL AND after_paid=before_paid+amount_uzs) OR (kind='payment_reversal' AND original_id IS NOT NULL AND after_paid=before_paid-amount_uzs))
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_finance_reversal_once ON academy_finance_receipts(tenant_id,original_id) WHERE original_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS academy_finance_receipts_collector ON academy_finance_receipts(tenant_id,collector_telegram_id,billing_month,created_at);
CREATE INDEX IF NOT EXISTS academy_finance_receipts_student ON academy_finance_receipts(tenant_id,student_id,billing_month,invoice_revision);
-- The original platform's audit trigger fires from this canonical update.
-- Abort the entire insert/transaction if the guarded invoice update fails.
CREATE TRIGGER IF NOT EXISTS academy_finance_receipt_apply AFTER INSERT ON academy_finance_receipts
BEGIN
 UPDATE parent_tuition SET paid_uzs=NEW.after_paid,revision=NEW.invoice_revision,updated_by=NEW.delegated_owner_user_id,updated_at=NEW.created_at
 WHERE tenant_id=NEW.tenant_id AND student_id=NEW.student_id AND billing_month=NEW.billing_month
 AND revision=NEW.invoice_revision-1 AND paid_uzs=NEW.before_paid AND exempt=0
 AND NEW.after_paid BETWEEN 0 AND amount_uzs-discount_uzs
 AND EXISTS(SELECT 1 FROM tenants t JOIN students s ON s.tenant_id=t.id WHERE t.id=NEW.tenant_id AND t.status='active' AND t.owner_user_id=NEW.delegated_owner_user_id AND s.id=NEW.student_id AND s.status='active');
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'FINANCE_INVOICE_CHANGED') END;
END;
CREATE TRIGGER IF NOT EXISTS academy_finance_receipt_immutable_update BEFORE UPDATE ON academy_finance_receipts BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS academy_finance_receipt_immutable_delete BEFORE DELETE ON academy_finance_receipts BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
CREATE TABLE IF NOT EXISTS academy_finance_bank(
 tenant_id TEXT NOT NULL,id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN('deposit','return','deposit_reversal','return_reversal')),
 collector_telegram_id TEXT NOT NULL,actor_telegram_id TEXT NOT NULL,
 amount_uzs INTEGER NOT NULL CHECK(amount_uzs BETWEEN 1 AND 1000000000),
 entry_date TEXT NOT NULL CHECK(entry_date>='2027-01-01'),
 deposit_id TEXT,original_id TEXT,reference TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_finance_bank_reverse_once ON academy_finance_bank(tenant_id,original_id) WHERE original_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS academy_finance_bank_collector ON academy_finance_bank(tenant_id,collector_telegram_id,entry_date);
CREATE INDEX IF NOT EXISTS academy_finance_bank_deposit ON academy_finance_bank(tenant_id,deposit_id);
CREATE TRIGGER IF NOT EXISTS academy_finance_bank_immutable_update BEFORE UPDATE ON academy_finance_bank BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS academy_finance_bank_immutable_delete BEFORE DELETE ON academy_finance_bank BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
CREATE TABLE IF NOT EXISTS academy_finance_audit(
 tenant_id TEXT NOT NULL,id TEXT NOT NULL,actor_telegram_id TEXT NOT NULL,
 action TEXT NOT NULL,target_id TEXT,outcome TEXT NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS academy_finance_audit_time ON academy_finance_audit(tenant_id,created_at);

CREATE TABLE IF NOT EXISTS academy_finance_discounts(
 tenant_id TEXT NOT NULL,id TEXT NOT NULL,student_id TEXT NOT NULL,student_name TEXT NOT NULL,
 billing_month TEXT NOT NULL CHECK(billing_month>='2027-01'),kind TEXT NOT NULL CHECK(kind IN('bonus','bonus_reversal')),
 percent INTEGER NOT NULL CHECK(percent BETWEEN 1 AND 100),amount_uzs INTEGER NOT NULL CHECK(amount_uzs>0),
 base_uzs INTEGER NOT NULL,before_discount INTEGER NOT NULL,after_discount INTEGER NOT NULL,
 before_reason TEXT NOT NULL,after_reason TEXT NOT NULL,contest_reason TEXT NOT NULL,contest_hash TEXT NOT NULL,
 original_id TEXT,invoice_revision INTEGER NOT NULL,actor_telegram_id TEXT NOT NULL,delegated_owner_user_id TEXT NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_finance_bonus_once ON academy_finance_discounts(tenant_id,student_id,billing_month,contest_hash) WHERE kind='bonus';
CREATE UNIQUE INDEX IF NOT EXISTS academy_finance_bonus_reversal_once ON academy_finance_discounts(tenant_id,original_id) WHERE original_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS academy_finance_bonus_student ON academy_finance_discounts(tenant_id,student_id,billing_month,created_at);
CREATE TRIGGER IF NOT EXISTS academy_finance_bonus_apply AFTER INSERT ON academy_finance_discounts
BEGIN
 UPDATE parent_tuition SET discount_uzs=NEW.after_discount,discount_reason=NEW.after_reason,revision=NEW.invoice_revision,updated_by=NEW.delegated_owner_user_id,updated_at=NEW.created_at
 WHERE tenant_id=NEW.tenant_id AND student_id=NEW.student_id AND billing_month=NEW.billing_month
 AND revision=NEW.invoice_revision-1 AND amount_uzs=NEW.base_uzs AND discount_uzs=NEW.before_discount AND discount_reason=NEW.before_reason AND exempt=0
 AND NEW.after_discount BETWEEN 0 AND amount_uzs AND paid_uzs<=amount_uzs-NEW.after_discount
 AND EXISTS(SELECT 1 FROM tenants t JOIN students s ON s.tenant_id=t.id WHERE t.id=NEW.tenant_id AND t.status='active' AND t.owner_user_id=NEW.delegated_owner_user_id AND s.id=NEW.student_id AND s.status='active');
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'FINANCE_DISCOUNT_CHANGED') END;
END;
CREATE TRIGGER IF NOT EXISTS academy_finance_bonus_immutable_update BEFORE UPDATE ON academy_finance_discounts BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS academy_finance_bonus_immutable_delete BEFORE DELETE ON academy_finance_discounts BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;

CREATE TRIGGER IF NOT EXISTS academy_finance_audit_immutable_update BEFORE UPDATE ON academy_finance_audit BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS academy_finance_audit_immutable_delete BEFORE DELETE ON academy_finance_audit BEGIN SELECT RAISE(ABORT,'FINANCE_IMMUTABLE'); END;
