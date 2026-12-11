-- Trial entitlement is independent of paid subscriptions. Existing accounts are not enrolled.
CREATE TABLE teacher_trials (
 identity_hash TEXT PRIMARY KEY CHECK(length(identity_hash)=64 AND identity_hash NOT GLOB '*[^0-9a-f]*'),
 tenant_id TEXT UNIQUE REFERENCES tenants(id) ON DELETE SET NULL,
 started_at INTEGER NOT NULL DEFAULT 0,
 expires_at INTEGER NOT NULL DEFAULT 0,
 CHECK((started_at=0 AND expires_at=0) OR (started_at>0 AND expires_at=started_at+604800))
);

-- A newly registered email teacher receives a pending marker. Verification (including
-- verified password reset) starts the clock in the same database transaction.
CREATE TRIGGER teacher_trial_email_verify AFTER UPDATE OF email_verified ON users
WHEN OLD.email_verified=0 AND NEW.email_verified=1 AND NEW.status='active'
 AND NEW.role='teacher' AND NEW.account_type='teacher' AND NEW.email IS NOT NULL
BEGIN
 UPDATE teacher_trials SET started_at=unixepoch(),expires_at=unixepoch()+604800
 WHERE started_at=0 AND tenant_id IN (
  SELECT t.id FROM tenants t JOIN tenant_memberships m ON m.tenant_id=t.id
  WHERE t.owner_user_id=NEW.id AND t.status='active' AND m.user_id=NEW.id
   AND m.role='tenant_owner' AND m.status='active'
 );
END;

DROP VIEW tenant_resource_limits;
DROP VIEW tenant_effective_limits;
CREATE VIEW tenant_effective_limits AS
WITH effective AS (
 SELECT t.id AS tenant_id,
 CASE WHEN p.plan IN ('pro','center') AND (p.expires_at=0 OR p.expires_at>unixepoch()) THEN p.plan
      WHEN p.tenant_id IS NULL AND tr.started_at>0 AND tr.expires_at>unixepoch() AND t.status='active' THEN 'center'
      ELSE 'free' END AS plan,
 CASE WHEN p.plan IN ('pro','center') AND (p.expires_at=0 OR p.expires_at>unixepoch()) THEN 'subscription'
      WHEN p.tenant_id IS NULL AND tr.started_at>0 AND tr.expires_at>unixepoch() AND t.status='active' THEN 'trial'
      ELSE 'free' END AS source,
 COALESCE(p.expires_at,0) AS stored_expires_at,
 COALESCE(p.note,'') AS stored_note,
 COALESCE(tr.expires_at,0) AS trial_expires_at
 FROM tenants t LEFT JOIN tenant_plans p ON p.tenant_id=t.id
 LEFT JOIN teacher_trials tr ON tr.tenant_id=t.id
)
SELECT e.tenant_id,e.plan,
 CASE e.source WHEN 'trial' THEN e.trial_expires_at WHEN 'subscription' THEN e.stored_expires_at ELSE 0 END AS expires_at,
 CASE e.source WHEN 'trial' THEN 'ULTRA Trial' WHEN 'subscription' THEN e.stored_note ELSE '' END AS note,
 c.max_groups,c.max_students,c.max_questions,e.source
FROM effective e JOIN teacher_plan_catalog c ON c.id=e.plan;

CREATE VIEW tenant_resource_limits AS
SELECT tenant_id,plan,max_groups,
 CASE WHEN tenant_id='tenant_bilimuz_official' THEN 50000 ELSE max_students END AS max_students,
 CASE WHEN tenant_id='tenant_bilimuz_official' THEN 50000 ELSE max_questions END AS max_questions
FROM tenant_effective_limits;
