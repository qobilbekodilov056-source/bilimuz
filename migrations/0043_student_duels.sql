-- Additive duel storage: immutable questions, server timestamps, one result per stage/pair.
CREATE TABLE student_duels (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 group_id TEXT NOT NULL,
 left_id TEXT NOT NULL,
 right_id TEXT NOT NULL,
 challenger_id TEXT NOT NULL,
 stage_key TEXT NOT NULL,
 xp INTEGER NOT NULL CHECK(xp>=0),
 subject TEXT NOT NULL,
 topic TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('invited','ready','running','completed','cancelled')),
 created_ms INTEGER NOT NULL,
 expires_ms INTEGER NOT NULL,
 started_ms INTEGER,
 left_ready INTEGER NOT NULL DEFAULT 0 CHECK(left_ready IN (0,1)),
 right_ready INTEGER NOT NULL DEFAULT 0 CHECK(right_ready IN (0,1)),
 questions_json TEXT,
 left_correct INTEGER CHECK(left_correct BETWEEN 0 AND 10),
 right_correct INTEGER CHECK(right_correct BETWEEN 0 AND 10),
 left_submitted_ms INTEGER,
 right_submitted_ms INTEGER,
 outcome TEXT CHECK(outcome IN ('left','right','draw')),
 completed_ms INTEGER,
 CHECK(left_id<right_id),
 CHECK(challenger_id IN (left_id,right_id)),
 CHECK(status!='completed' OR (outcome IS NOT NULL AND completed_ms IS NOT NULL AND left_correct IS NOT NULL AND right_correct IS NOT NULL)),
 FOREIGN KEY(tenant_id,group_id) REFERENCES groups(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,left_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,right_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX duel_official_pair ON student_duels(tenant_id,group_id,stage_key,left_id,right_id) WHERE status!='cancelled';
CREATE INDEX duel_left ON student_duels(tenant_id,left_id,created_ms DESC);
CREATE INDEX duel_right ON student_duels(tenant_id,right_id,created_ms DESC);
CREATE INDEX duel_rank_results ON student_duels(tenant_id,group_id,status,stage_key);
