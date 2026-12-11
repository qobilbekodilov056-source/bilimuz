-- Active student quota
DROP TRIGGER student_quota;

CREATE TRIGGER student_quota
BEFORE INSERT ON students
WHEN NEW.status='active'
AND (
    SELECT COUNT(*) FROM students
    WHERE tenant_id=NEW.tenant_id
      AND status='active'
) >= COALESCE((
    SELECT max_students FROM tenant_resource_limits
    WHERE tenant_id=NEW.tenant_id
),0)
BEGIN
    SELECT RAISE(ABORT,'student_quota_exceeded');
END;

-- Student reactivation and tenant transfer protection
CREATE TRIGGER student_quota_update
BEFORE UPDATE OF status,tenant_id ON students
WHEN NEW.status='active'
AND (
    OLD.status!='active'
    OR NEW.tenant_id!=OLD.tenant_id
)
AND (
    SELECT COUNT(*) FROM students
    WHERE tenant_id=NEW.tenant_id
      AND status='active'
) >= COALESCE((
    SELECT max_students FROM tenant_resource_limits
    WHERE tenant_id=NEW.tenant_id
),0)
BEGIN
    SELECT RAISE(ABORT,'student_quota_exceeded');
END;

-- Group quota
CREATE TRIGGER group_quota
BEFORE INSERT ON groups
WHEN (
    SELECT COUNT(*) FROM groups
    WHERE tenant_id=NEW.tenant_id
) >= COALESCE((
    SELECT max_groups FROM tenant_resource_limits
    WHERE tenant_id=NEW.tenant_id
),0)
BEGIN
    SELECT RAISE(ABORT,'group_quota_exceeded');
END;

-- Group tenant transfer protection
CREATE TRIGGER group_quota_update
BEFORE UPDATE OF tenant_id ON groups
WHEN NEW.tenant_id!=OLD.tenant_id
AND (
    SELECT COUNT(*) FROM groups
    WHERE tenant_id=NEW.tenant_id
) >= COALESCE((
    SELECT max_groups FROM tenant_resource_limits
    WHERE tenant_id=NEW.tenant_id
),0)
BEGIN
    SELECT RAISE(ABORT,'group_quota_exceeded');
END;

-- Optimize active student quota queries
CREATE INDEX IF NOT EXISTS idx_students_tenant_status
ON students(tenant_id,status);
