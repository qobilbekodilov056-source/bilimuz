-- Plan settings are stored in the already backed-up system_settings table.
-- No seed row is required: old backups without overrides use the original defaults.
DROP VIEW teacher_plan_catalog;
CREATE VIEW teacher_plan_catalog AS
WITH defaults(id,name,price,max_groups,max_students,max_questions) AS (
 VALUES ('free','Start (Bepul)',0,2,50,300),
 ('pro','Ustoz Pro',49000,20,300,5000),
 ('center','Ultra',199000,200,2500,25000)
), config AS (
 SELECT d.*, CASE WHEN json_valid(s.value_json) THEN s.value_json ELSE '{}' END AS cfg
 FROM defaults d LEFT JOIN system_settings s ON s.key='teacher_plan:'||d.id
)
SELECT id,name,
 CASE WHEN id='free' THEN 0 WHEN json_type(cfg,'$.price')='integer' AND json_extract(cfg,'$.price') BETWEEN 1000 AND 10000000 THEN json_extract(cfg,'$.price') ELSE price END AS price,
 CASE WHEN json_type(cfg,'$.max_groups')='integer' AND json_extract(cfg,'$.max_groups') BETWEEN 1 AND 1000 THEN json_extract(cfg,'$.max_groups') ELSE max_groups END AS max_groups,
 CASE WHEN json_type(cfg,'$.max_students')='integer' AND json_extract(cfg,'$.max_students') BETWEEN 1 AND 50000 THEN json_extract(cfg,'$.max_students') ELSE max_students END AS max_students,
 CASE WHEN json_type(cfg,'$.max_questions')='integer' AND json_extract(cfg,'$.max_questions') BETWEEN 1 AND 250000 THEN json_extract(cfg,'$.max_questions') ELSE max_questions END AS max_questions,
 COALESCE(json_extract(cfg,'$.revision'),'default') AS revision
FROM config;
