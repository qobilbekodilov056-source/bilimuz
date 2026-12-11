-- MEGA04: range scans for submitted attempts, including per-student knowledge maps.
CREATE INDEX IF NOT EXISTS attempts_report_tenant_date
 ON attempts(tenant_id,submitted_at,student_id) WHERE status='submitted';
CREATE INDEX IF NOT EXISTS attempts_report_student_date
 ON attempts(tenant_id,student_id,submitted_at) WHERE status='submitted';
