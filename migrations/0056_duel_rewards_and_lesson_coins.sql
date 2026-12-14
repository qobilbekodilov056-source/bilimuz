-- Preserve existing duel history, extend score range for longer friendly matches.
CREATE TABLE student_duels_v2 (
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
 left_correct INTEGER CHECK(left_correct BETWEEN 0 AND 30),
 right_correct INTEGER CHECK(right_correct BETWEEN 0 AND 30),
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

INSERT INTO student_duels_v2 SELECT * FROM student_duels;
DROP TABLE student_duels;
ALTER TABLE student_duels_v2 RENAME TO student_duels;
CREATE UNIQUE INDEX duel_official_pair ON student_duels(tenant_id,group_id,stage_key,left_id,right_id) WHERE status!='cancelled';
CREATE INDEX duel_left ON student_duels(tenant_id,left_id,created_ms DESC);
CREATE INDEX duel_right ON student_duels(tenant_id,right_id,created_ms DESC);
CREATE INDEX duel_rank_results ON student_duels(tenant_id,group_id,status,stage_key);

-- Only completed v2 friendly matches are rewarded. Historical duels are unchanged.
CREATE TABLE duel_reward_ledger (
 tenant_id TEXT NOT NULL, student_id TEXT NOT NULL, match_id TEXT NOT NULL, opponent_id TEXT NOT NULL,
 earned_date TEXT NOT NULL, xp INTEGER NOT NULL CHECK(xp BETWEEN 0 AND 60),
 coins INTEGER NOT NULL CHECK(coins BETWEEN 0 AND 30), created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id,match_id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX duel_rewards_daily ON duel_reward_ledger(tenant_id,student_id,earned_date);
CREATE INDEX duel_rewards_pair ON duel_reward_ledger(tenant_id,student_id,opponent_id,earned_date);
CREATE TRIGGER duel_reward_completed AFTER UPDATE OF status ON student_duels
WHEN NEW.status='completed' AND OLD.status='running' AND NEW.stage_key LIKE 'friendly:%:v2:%'
BEGIN
 INSERT INTO duel_reward_ledger(tenant_id,student_id,match_id,opponent_id,earned_date,xp,coins,created_at)
 SELECT NEW.tenant_id,p.student_id,NEW.id,p.opponent_id,date(NEW.completed_ms/1000,'unixepoch','+5 hours'),
  CASE WHEN EXISTS(SELECT 1 FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.opponent_id=p.opponent_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours') AND r.match_id<>NEW.id) THEN 0
   ELSE MAX(0,MIN(p.correct*CASE WHEN NEW.outcome=p.side THEN 2 ELSE 1 END,150-COALESCE((SELECT SUM(r.xp) FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours')),0))) END,
  CASE WHEN EXISTS(SELECT 1 FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.opponent_id=p.opponent_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours') AND r.match_id<>NEW.id) THEN 0
   ELSE MAX(0,MIN(CASE WHEN NEW.outcome=p.side THEN p.correct ELSE p.correct/2 END,100-COALESCE((SELECT SUM(r.coins) FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours')),0))) END,
  NEW.completed_ms/1000
 FROM (SELECT NEW.left_id student_id,NEW.right_id opponent_id,NEW.left_correct correct,'left' side
       UNION ALL SELECT NEW.right_id,NEW.left_id,NEW.right_correct,'right') p
 WHERE NEW.left_submitted_ms IS NOT NULL AND NEW.right_submitted_ms IS NOT NULL
 ON CONFLICT DO NOTHING;
END;
CREATE TABLE lesson_coin_awards (
 tenant_id TEXT NOT NULL,id TEXT NOT NULL,student_id TEXT NOT NULL,group_id TEXT NOT NULL,
 lesson_date TEXT NOT NULL,coins INTEGER NOT NULL CHECK(coins BETWEEN 1 AND 1000),
 topic TEXT NOT NULL DEFAULT '',reason TEXT NOT NULL DEFAULT '',actor_id TEXT NOT NULL,
 created_at INTEGER NOT NULL,revoked_at INTEGER,revoked_by TEXT,
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,group_id) REFERENCES groups(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX lesson_coins_student ON lesson_coin_awards(tenant_id,student_id,created_at);
CREATE INDEX lesson_coins_period ON lesson_coin_awards(tenant_id,group_id,lesson_date);
-- Explicit opt-in for workspace questions. Bind consent to the exact version.
CREATE TABLE duel_question_permissions (
 tenant_id TEXT NOT NULL,question_id TEXT NOT NULL,version INTEGER NOT NULL,actor_id TEXT NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,question_id),
 FOREIGN KEY(tenant_id,question_id) REFERENCES questions(tenant_id,id) ON DELETE CASCADE
);
