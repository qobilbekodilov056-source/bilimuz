-- Monthly tuition, distinct from platform subscriptions and student coins.
CREATE TABLE parent_tuition (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 student_id TEXT NOT NULL,
 billing_month TEXT NOT NULL CHECK(length(billing_month)=7 AND billing_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(billing_month,6,2) BETWEEN '01' AND '12'),
 due_date TEXT NOT NULL CHECK(date(due_date,'+0 days') IS due_date AND length(due_date)=10),
 amount_uzs INTEGER NOT NULL CHECK(typeof(amount_uzs)='integer' AND amount_uzs BETWEEN 0 AND 1000000000),
 discount_uzs INTEGER NOT NULL DEFAULT 0 CHECK(typeof(discount_uzs)='integer' AND discount_uzs BETWEEN 0 AND amount_uzs),
 discount_reason TEXT NOT NULL DEFAULT '' CHECK(length(discount_reason)<=300 AND (discount_uzs=0 OR length(trim(discount_reason))>0)),
 exempt INTEGER NOT NULL DEFAULT 0 CHECK(exempt IN (0,1)),
 exemption_reason TEXT NOT NULL DEFAULT '' CHECK(length(exemption_reason)<=300 AND (exempt=0 OR length(trim(exemption_reason))>0)),
 paid_uzs INTEGER NOT NULL DEFAULT 0 CHECK(typeof(paid_uzs)='integer' AND paid_uzs BETWEEN 0 AND amount_uzs-discount_uzs AND (exempt=0 OR paid_uzs=0)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 updated_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(tenant_id,student_id,billing_month),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX parent_tuition_due ON parent_tuition(tenant_id,due_date);
