-- Opt-in recurring tuition rules. No existing invoice is changed by this migration.
CREATE TABLE tuition_automation_rules (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 scope_type TEXT NOT NULL CHECK(scope_type IN ('all','group','student')),
 scope_id TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 amount_uzs INTEGER NOT NULL CHECK(amount_uzs BETWEEN 0 AND 1000000000),
 create_day INTEGER NOT NULL CHECK(create_day BETWEEN 1 AND 31),
 due_day INTEGER NOT NULL CHECK(due_day BETWEEN create_day AND 31),
 create_time TEXT NOT NULL DEFAULT '00:00',
 include_new INTEGER NOT NULL CHECK(include_new IN (0,1)),
 exempt INTEGER NOT NULL CHECK(exempt IN (0,1)),
 effective_month TEXT NOT NULL,
 updated_by TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,scope_type,scope_id)
);
CREATE TABLE tuition_payment_audit (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 student_id TEXT NOT NULL,
 billing_month TEXT NOT NULL,
 previous_paid_uzs INTEGER NOT NULL,
 paid_uzs INTEGER NOT NULL,
 actor_user_id TEXT,
 revision INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX tuition_payment_audit_student ON tuition_payment_audit(tenant_id,student_id,billing_month,created_at);
CREATE TRIGGER tuition_payment_audit_update AFTER UPDATE OF paid_uzs ON parent_tuition
WHEN OLD.paid_uzs<>NEW.paid_uzs
BEGIN
 INSERT INTO tuition_payment_audit VALUES(lower(hex(randomblob(16))),NEW.tenant_id,NEW.student_id,NEW.billing_month,OLD.paid_uzs,NEW.paid_uzs,NEW.updated_by,NEW.revision,NEW.updated_at);
END;
CREATE TRIGGER tuition_payment_audit_insert AFTER INSERT ON parent_tuition
WHEN NEW.paid_uzs>0
BEGIN
 INSERT INTO tuition_payment_audit VALUES(lower(hex(randomblob(16))),NEW.tenant_id,NEW.student_id,NEW.billing_month,0,NEW.paid_uzs,NEW.updated_by,NEW.revision,NEW.updated_at);
END;
