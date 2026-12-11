-- Unified effective subscription limits
CREATE VIEW tenant_effective_limits AS
WITH effective AS (
    SELECT
        t.id AS tenant_id,
        CASE
            WHEN p.plan IN ('pro','center')
             AND (
                 p.expires_at=0
                 OR p.expires_at>unixepoch()
             )
            THEN p.plan
            ELSE 'free'
        END AS plan,
        COALESCE(p.expires_at,0) AS stored_expires_at,
        COALESCE(p.note,'') AS stored_note
    FROM tenants t
    LEFT JOIN tenant_plans p ON p.tenant_id=t.id
)
SELECT
    tenant_id,
    plan,
    CASE WHEN plan='free'
         THEN 0 ELSE stored_expires_at
    END AS expires_at,
    CASE WHEN plan='free'
         THEN '' ELSE stored_note
    END AS note,
    CASE plan
        WHEN 'pro' THEN 20
        WHEN 'center' THEN 200
        ELSE 2
    END AS max_groups,
    CASE plan
        WHEN 'pro' THEN 300
        WHEN 'center' THEN 2500
        ELSE 30
    END AS max_students,
    CASE plan
        WHEN 'pro' THEN 1000
        WHEN 'center' THEN 5000
        ELSE 60
    END AS max_questions
FROM effective;
