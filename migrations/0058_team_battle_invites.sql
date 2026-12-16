CREATE TABLE team_battle_invites (
 tenant_id TEXT NOT NULL, battle_id TEXT NOT NULL, student_id TEXT NOT NULL,
 created_ms INTEGER NOT NULL, declined_ms INTEGER,
 PRIMARY KEY(tenant_id,battle_id,student_id),
 FOREIGN KEY(tenant_id,battle_id) REFERENCES team_battles(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX team_battle_invites_recipient ON team_battle_invites(tenant_id,student_id,created_ms DESC);
