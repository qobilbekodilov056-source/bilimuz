-- Effective resource limits including the official system workspace
CREATE VIEW tenant_resource_limits AS
SELECT
    tenant_id,
    plan,
    max_groups,
    CASE WHEN tenant_id='tenant_bilimuz_official'
         THEN 50000 ELSE max_students
    END AS max_students,
    CASE WHEN tenant_id='tenant_bilimuz_official'
         THEN 50000 ELSE max_questions
    END AS max_questions
FROM tenant_effective_limits;

DROP TRIGGER question_quota;

CREATE TRIGGER question_quota
BEFORE INSERT ON questions
WHEN (
    SELECT COUNT(*) FROM questions
    WHERE tenant_id=NEW.tenant_id
) >= COALESCE((
    SELECT max_questions FROM tenant_resource_limits
    WHERE tenant_id=NEW.tenant_id
),0)
BEGIN
    SELECT RAISE(ABORT,'question_quota_exceeded');
END;

CREATE TRIGGER question_quota_tenant_update
BEFORE UPDATE OF tenant_id ON questions
WHEN NEW.tenant_id != OLD.tenant_id
AND (
    SELECT COUNT(*) FROM questions
    WHERE tenant_id=NEW.tenant_id
) >= COALESCE((
    SELECT max_questions FROM tenant_resource_limits
    WHERE tenant_id=NEW.tenant_id
),0)
BEGIN
    SELECT RAISE(ABORT,'question_quota_exceeded');
END;
