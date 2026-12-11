-- Enforce verified official publication snapshots

CREATE TRIGGER official_publication_insert_guard
BEFORE INSERT ON store_items

WHEN NEW.status='approved'
AND EXISTS (
    SELECT 1 FROM store_submissions s
    WHERE s.id=NEW.submission_id
      AND s.tenant_id='tenant_bilimuz_official'
)
AND NOT EXISTS (
    SELECT 1
    FROM store_submissions s
    JOIN questions q
      ON q.id=s.question_id
      AND q.tenant_id=s.tenant_id
    JOIN question_versions v
      ON v.question_id=s.question_id
      AND v.tenant_id=s.tenant_id
      AND v.version=s.source_version
    WHERE s.id=NEW.submission_id
      AND s.tenant_id='tenant_bilimuz_official'
      AND q.archived=0
      AND s.source_version=q.content_version
      AND s.consent_source='official'
      AND LENGTH(TRIM(s.consent_actor_id))>0
      AND s.consent_at>0
      AND s.license='CC-BY-4.0'
      AND s.moderation_status='approved'
      AND s.reviewer_id IS NOT NULL
      AND s.content_json=v.content_json
      AND v.content_json=q.content_json
      AND NEW.fingerprint=s.fingerprint
      AND s.fingerprint=q.fingerprint
      AND json_valid(NEW.public_content_json)
      AND json_extract(
          NEW.public_content_json,'$.question'
      )=json(s.content_json)
      AND json_extract(
          NEW.public_content_json,'$.source_version'
      )=s.source_version
      AND json_extract(
          NEW.public_content_json,'$.license'
      )=s.license
)
BEGIN
    SELECT RAISE(ABORT, 'official_publication_not_verified');
END;

CREATE TRIGGER official_publication_update_guard
BEFORE UPDATE ON store_items

WHEN NEW.status='approved'
AND EXISTS (
    SELECT 1 FROM store_submissions s
    WHERE s.id=NEW.submission_id
      AND s.tenant_id='tenant_bilimuz_official'
)
AND NOT EXISTS (
    SELECT 1
    FROM store_submissions s
    JOIN questions q
      ON q.id=s.question_id
      AND q.tenant_id=s.tenant_id
    JOIN question_versions v
      ON v.question_id=s.question_id
      AND v.tenant_id=s.tenant_id
      AND v.version=s.source_version
    WHERE s.id=NEW.submission_id
      AND s.tenant_id='tenant_bilimuz_official'
      AND q.archived=0
      AND s.source_version=q.content_version
      AND s.consent_source='official'
      AND LENGTH(TRIM(s.consent_actor_id))>0
      AND s.consent_at>0
      AND s.license='CC-BY-4.0'
      AND s.moderation_status='approved'
      AND s.reviewer_id IS NOT NULL
      AND s.content_json=v.content_json
      AND v.content_json=q.content_json
      AND NEW.fingerprint=s.fingerprint
      AND s.fingerprint=q.fingerprint
      AND json_valid(NEW.public_content_json)
      AND json_extract(
          NEW.public_content_json,'$.question'
      )=json(s.content_json)
      AND json_extract(
          NEW.public_content_json,'$.source_version'
      )=s.source_version
      AND json_extract(
          NEW.public_content_json,'$.license'
      )=s.license
)
BEGIN
    SELECT RAISE(ABORT, 'official_publication_not_verified');
END;
