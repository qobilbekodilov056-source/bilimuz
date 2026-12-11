-- Read-only; safe to execute on local or remote D1.
SELECT COUNT(*) AS active_questions FROM questions WHERE archived=0;
SELECT COUNT(*) AS missing_current_versions FROM questions q
WHERE q.archived=0 AND NOT EXISTS (
 SELECT 1 FROM question_versions v WHERE v.tenant_id=q.tenant_id
 AND v.question_id=q.id AND v.version=q.content_version
);
SELECT COUNT(*) AS mismatched_current_versions FROM questions q
JOIN question_versions v ON v.tenant_id=q.tenant_id AND v.question_id=q.id AND v.version=q.content_version
WHERE q.archived=0 AND v.content_json<>q.content_json;
SELECT i.status,s.consent_source,COUNT(*) AS total FROM store_items i
JOIN store_submissions s ON s.id=i.submission_id GROUP BY i.status,s.consent_source;
SELECT COUNT(*) AS short_or_legacy_active_codes FROM students
WHERE status='active' AND (length(student_code)<>32 OR student_code GLOB '*[^A-F0-9]*');
SELECT COUNT(*) AS ambiguous_active_code_groups FROM (
 SELECT UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ','')) AS code
 FROM students s JOIN tenants t ON t.id=s.tenant_id
 WHERE s.status='active' AND t.status='active' GROUP BY code HAVING COUNT(*)>1
);
PRAGMA foreign_key_check;
