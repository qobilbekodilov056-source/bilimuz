-- One final outcome per immutable published test card.
CREATE TABLE tuition_prizes (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 card_id TEXT NOT NULL,
 attempt_id TEXT,
 student_id TEXT,
 card_title TEXT NOT NULL,
 percent INTEGER NOT NULL CHECK(percent BETWEEN 1 AND 100),
 billing_month TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','applied','no_winner','expired')),
 applied_uzs INTEGER NOT NULL DEFAULT 0 CHECK(applied_uzs>=0),
 decided_at INTEGER NOT NULL,
 applied_at INTEGER,
 PRIMARY KEY(tenant_id,card_id),
 CHECK((status='no_winner' AND student_id IS NULL AND attempt_id IS NULL) OR (status<>'no_winner' AND student_id IS NOT NULL AND attempt_id IS NOT NULL))
);
CREATE INDEX tuition_prizes_pending ON tuition_prizes(status,billing_month,tenant_id,student_id);
CREATE TRIGGER tuition_prize_apply AFTER UPDATE OF status ON tuition_prizes
WHEN OLD.status='pending' AND NEW.status='applied'
BEGIN
 UPDATE parent_tuition SET discount_uzs=discount_uzs+NEW.applied_uzs,
 discount_reason=substr(CASE WHEN discount_reason='' THEN '' ELSE discount_reason||'; ' END||'Test yutug‘i: '||NEW.card_title||' ('||NEW.percent||'%)',1,300),
 revision=revision+1,updated_at=NEW.applied_at
 WHERE tenant_id=NEW.tenant_id AND student_id=NEW.student_id AND billing_month=NEW.billing_month AND exempt=0
 AND amount_uzs-discount_uzs-paid_uzs>=NEW.applied_uzs;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'tuition prize invoice changed') END;
END;
