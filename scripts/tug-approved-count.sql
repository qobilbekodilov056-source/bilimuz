-- Read-only inventory for the exact TUG ARENA eligibility policy.
WITH eligible AS (
SELECT i.id, s.content_json, s.attribution, q.category, json_extract(s.content_json,'$.topic') AS topic, q.level FROM store_items i JOIN store_submissions s ON s.id=i.submission_id JOIN questions q ON q.id=s.question_id AND q.tenant_id=s.tenant_id JOIN tenants t ON t.id=s.tenant_id JOIN question_versions v ON v.question_id=s.question_id AND v.tenant_id=s.tenant_id AND v.version=s.source_version WHERE i.status='approved' AND s.moderation_status='approved' AND t.status='active' AND q.archived=0 AND ((s.consent_source='official' AND s.tenant_id='tenant_bilimuz_official') OR (s.consent_source='teacher_explicit' AND s.tenant_id!='tenant_bilimuz_official')) AND LENGTH(TRIM(s.consent_actor_id))>0 AND s.consent_at>0 AND s.license='CC-BY-4.0' AND s.reviewer_id IS NOT NULL AND s.content_json=v.content_json AND i.fingerprint=s.fingerprint AND json_valid(s.content_json) AND json_valid(i.public_content_json) AND json_extract(i.public_content_json,'$.question')=json(s.content_json) AND json_extract(i.public_content_json,'$.source_version')=s.source_version AND json_extract(i.public_content_json,'$.license')=s.license AND (s.consent_source!='official' OR (s.tenant_id='tenant_bilimuz_official' AND s.source_version=q.content_version AND s.content_json=q.content_json AND q.fingerprint=s.fingerprint))
)
SELECT
  json_extract(content_json, '$.category') AS subject,
  COALESCE(topic, '') AS topic,
  json_extract(content_json, '$.level') AS difficulty,
  COUNT(*) AS approved_count,
  SUM(COUNT(*)) OVER () AS approved_total
FROM eligible
WHERE json_extract(content_json, '$.kind') IN ('single', 'multiple', 'truefalse', 'code')
  AND COALESCE(json_extract(content_json, '$.image_url'), '') = ''
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
