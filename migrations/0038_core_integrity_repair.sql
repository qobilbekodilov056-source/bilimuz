-- MEGA01: reconstruct only the current snapshot, never historical versions.
-- created_at records repair time, not the original historical creation time.
INSERT INTO question_versions(id,tenant_id,question_id,version,content_json,created_at)
SELECT lower(hex(randomblob(16))),q.tenant_id,q.id,q.content_version,q.content_json,
       CAST(strftime('%s','now') AS INTEGER)
FROM questions q
WHERE q.archived=0 AND q.content_version>=1
  AND CASE WHEN json_valid(q.content_json) THEN json_type(q.content_json)='object' ELSE 0 END
  AND NOT EXISTS (
    SELECT 1 FROM question_versions v
    WHERE v.tenant_id=q.tenant_id AND v.question_id=q.id AND v.version=q.content_version
  );

-- Quarantine only publications without recorded rights evidence.
-- Retain item IDs, snapshots, consent evidence, historical results and private questions.
UPDATE store_submissions
SET moderation_status='changes_requested',
    reason='[MEGA01: consent review required] ' || reason
WHERE id IN (
  SELECT i.submission_id FROM store_items i
  JOIN store_submissions s ON s.id=i.submission_id
  WHERE i.status='approved' AND (
    s.consent_source='unverified' OR COALESCE(TRIM(s.consent_actor_id),'')=''
    OR s.consent_at<=0 OR s.license<>'CC-BY-4.0'
    OR (s.consent_source='official' AND s.tenant_id<>'tenant_bilimuz_official')
  )
);
UPDATE store_items
SET status='revoked'
WHERE status='approved' AND submission_id IN (
  SELECT id FROM store_submissions
  WHERE moderation_status='changes_requested' AND reason LIKE '[MEGA01: consent review required] %'
);
