-- Explicit publication consent evidence
ALTER TABLE store_submissions
ADD COLUMN consent_source TEXT NOT NULL DEFAULT 'unverified'
CHECK(consent_source IN ('unverified','teacher_explicit','official'));

ALTER TABLE store_submissions
ADD COLUMN consent_actor_id TEXT;
