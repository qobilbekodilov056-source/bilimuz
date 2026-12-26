-- Link only after a separately verified owner approves recovery AND private code delivery succeeds.
-- No credential is read or released here. No name-only automatic linking.
CREATE TRIGGER IF NOT EXISTS academy_recovery_autolink_after_delivery
AFTER UPDATE OF outcome ON academy_recovery_audit
WHEN OLD.outcome='released_approved' AND NEW.outcome='released_approved_delivered'
BEGIN
 INSERT OR IGNORE INTO academy_telegram_links(tenant_id,student_id,telegram_id,linked_at)
 SELECT r.tenant_id,r.candidate_student_id,r.caller_telegram_id,NEW.completed_at
 FROM academy_recovery_requests r
 JOIN students s ON s.tenant_id=r.tenant_id AND s.id=r.candidate_student_id
 JOIN tenants t ON t.id=r.tenant_id
 WHERE r.tenant_id='ef2e64d5-735f-4953-815e-f54c41c1c137'
 AND r.tenant_id=NEW.tenant_id AND r.request_id=NEW.request_id
 AND r.caller_telegram_id=NEW.caller_telegram_id AND r.candidate_student_id=NEW.matched_student_id
 AND r.status='approved' AND r.reviewed_by='8762959789' AND NEW.actor_telegram_id=r.reviewed_by
 AND NEW.event_id LIKE 'review:%' AND r.reviewed_at BETWEEN r.created_at AND r.expires_at
 AND NEW.completed_at BETWEEN r.reviewed_at AND r.reviewed_at+900
 AND s.status='active' AND s.group_id IS NOT NULL AND t.status='active'
 AND EXISTS(SELECT 1 FROM student_login_codes c WHERE c.tenant_id=r.tenant_id AND c.student_id=r.candidate_student_id)
 AND NOT EXISTS(SELECT 1 FROM academy_finance_staff f WHERE f.tenant_id=r.tenant_id AND f.telegram_id=r.caller_telegram_id AND f.status='active')
 AND NOT EXISTS(SELECT 1 FROM academy_telegram_links l WHERE l.tenant_id=r.tenant_id AND (l.student_id=r.candidate_student_id OR l.telegram_id=r.caller_telegram_id))
 AND NOT EXISTS(SELECT 1 FROM academy_recovery_requests x WHERE x.tenant_id=r.tenant_id AND x.status='approved' AND x.request_id<>r.request_id AND ((x.candidate_student_id=r.candidate_student_id AND x.caller_telegram_id<>r.caller_telegram_id) OR (x.caller_telegram_id=r.caller_telegram_id AND x.candidate_student_id<>r.candidate_student_id)));
END;
