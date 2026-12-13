-- Durable, idempotent rewards from authoritative game rooms, not client scores.
CREATE TABLE game_reward_ledger (
 tenant_id TEXT NOT NULL, student_id TEXT NOT NULL, match_id TEXT NOT NULL,
 player_id TEXT NOT NULL, game_id TEXT NOT NULL, earned_date TEXT NOT NULL,
 correct INTEGER NOT NULL CHECK(correct BETWEEN 0 AND 100),
 xp INTEGER NOT NULL CHECK(xp BETWEEN 0 AND 150),
 coins INTEGER NOT NULL CHECK(coins BETWEEN 0 AND 100),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id,match_id),
 UNIQUE(match_id,player_id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX game_reward_daily ON game_reward_ledger(tenant_id,student_id,earned_date);
