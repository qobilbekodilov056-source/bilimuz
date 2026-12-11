-- Central teacher plan catalogue. Keep legacy center IDs and paid prices.
-- No subscription or historical order is rewritten.
CREATE VIEW teacher_plan_catalog AS
SELECT 'free' AS id, 'Start (Bepul)' AS name, 0 AS price,
       2 AS max_groups, 50 AS max_students, 300 AS max_questions
UNION ALL SELECT 'pro', 'Ustoz Pro', 49000, 20, 300, 5000
UNION ALL SELECT 'center', 'Ultra', 199000, 200, 2500, 25000;

DROP VIEW tenant_resource_limits;
DROP VIEW tenant_effective_limits;

CREATE VIEW tenant_effective_limits AS
WITH effective AS (
 SELECT t.id AS tenant_id,
   CASE WHEN p.plan IN ('pro','center') AND (p.expires_at=0 OR p.expires_at>unixepoch())
        THEN p.plan ELSE 'free' END AS plan,
   COALESCE(p.expires_at,0) AS stored_expires_at,
   COALESCE(p.note,'') AS stored_note
 FROM tenants t LEFT JOIN tenant_plans p ON p.tenant_id=t.id
)
SELECT e.tenant_id,e.plan,
 CASE WHEN e.plan='free' THEN 0 ELSE e.stored_expires_at END AS expires_at,
 CASE WHEN e.plan='free' THEN '' ELSE e.stored_note END AS note,
 c.max_groups,c.max_students,c.max_questions
FROM effective e JOIN teacher_plan_catalog c ON c.id=e.plan;

CREATE VIEW tenant_resource_limits AS
SELECT tenant_id,plan,max_groups,
 CASE WHEN tenant_id='tenant_bilimuz_official' THEN 50000 ELSE max_students END AS max_students,
 CASE WHEN tenant_id='tenant_bilimuz_official' THEN 50000 ELSE max_questions END AS max_questions
FROM tenant_effective_limits;
