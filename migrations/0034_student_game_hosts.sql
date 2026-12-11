-- Student-only TUG ARENA launch grants; no fabricated teacher sessions.
CREATE TABLE student_game_grants (
 id TEXT PRIMARY KEY,
 game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
 game_url TEXT NOT NULL,
 student_id TEXT NOT NULL,
 tenant_id TEXT NOT NULL,
 student_code_hash TEXT NOT NULL,
 host_token_hash TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'lobby' CHECK(state IN ('lobby','ready')),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX student_game_grants_expiry ON student_game_grants(expires_at);
CREATE INDEX student_game_grants_student ON student_game_grants(student_id,expires_at);
