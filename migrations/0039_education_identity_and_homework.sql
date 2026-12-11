-- Existing archive rows have no reliable student identity: leave them NULL.
ALTER TABLE archived_results ADD COLUMN student_id TEXT;
CREATE INDEX archived_results_student ON archived_results(tenant_id,student_id,submitted_at);
-- Individual assignments are never widened to a group when the student changes group.
ALTER TABLE assignments ADD COLUMN target_student_id TEXT;
CREATE INDEX assignments_student ON assignments(tenant_id,target_student_id,status);
CREATE TRIGGER individual_assignment_insert_guard BEFORE INSERT ON assignments
WHEN NEW.target_student_id IS NOT NULL AND (NEW.group_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM students s WHERE s.tenant_id=NEW.tenant_id AND s.id=NEW.target_student_id))
BEGIN SELECT RAISE(ABORT,'invalid_individual_assignment_target'); END;
CREATE TRIGGER individual_assignment_update_guard BEFORE UPDATE OF target_student_id,group_id,tenant_id ON assignments
WHEN NEW.target_student_id IS NOT OLD.target_student_id OR (NEW.target_student_id IS NOT NULL AND (NEW.group_id IS NOT NULL OR NEW.tenant_id IS NOT OLD.tenant_id))
BEGIN SELECT RAISE(ABORT,'individual_assignment_target_immutable'); END;
