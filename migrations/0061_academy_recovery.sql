-- Private Telegram recovery: no credential or plaintext supplied name is stored.
CREATE TABLE IF NOT EXISTS academy_recovery_requests (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 request_id TEXT NOT NULL, caller_telegram_id TEXT NOT NULL,
 candidate_student_id TEXT NOT NULL, name_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('pending','approved','denied','expired')),
 reviewed_by TEXT, reviewed_at INTEGER,
 PRIMARY KEY(tenant_id,request_id),
 FOREIGN KEY(tenant_id,candidate_student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS academy_recovery_pending_student
 ON academy_recovery_requests(tenant_id,candidate_student_id) WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS academy_recovery_pending_caller
 ON academy_recovery_requests(tenant_id,caller_telegram_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS academy_recovery_caller ON academy_recovery_requests(tenant_id,caller_telegram_id,status);
CREATE TABLE IF NOT EXISTS academy_recovery_audit (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 event_id TEXT NOT NULL, caller_telegram_id TEXT NOT NULL,
 matched_student_id TEXT, actor_telegram_id TEXT,
 request_id TEXT, created_at INTEGER NOT NULL, completed_at INTEGER, outcome TEXT NOT NULL,
 PRIMARY KEY(tenant_id,event_id)
);
CREATE INDEX IF NOT EXISTS academy_recovery_audit_caller ON academy_recovery_audit(tenant_id,caller_telegram_id,created_at);
CREATE INDEX IF NOT EXISTS academy_recovery_audit_actor ON academy_recovery_audit(tenant_id,actor_telegram_id,created_at);
CREATE INDEX IF NOT EXISTS academy_recovery_audit_time ON academy_recovery_audit(tenant_id,created_at);
