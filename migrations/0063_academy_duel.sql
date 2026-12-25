-- Telegram Duel snapshots and idempotent canonical rewards. No separate XP balance.
CREATE TABLE academy_duel_matches(
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 id TEXT NOT NULL, left_id TEXT NOT NULL, right_id TEXT NOT NULL,
 left_tg TEXT NOT NULL, right_tg TEXT NOT NULL,
 questions_json TEXT NOT NULL,
 created_ms INTEGER NOT NULL,
 completed_ms INTEGER,
 left_answers TEXT, right_answers TEXT,
 left_correct INTEGER CHECK(left_correct BETWEEN 0 AND 10),
 right_correct INTEGER CHECK(right_correct BETWEEN 0 AND 10),
 outcome TEXT CHECK(outcome IN ('left','right','draw')),
 PRIMARY KEY(tenant_id,id),
 CHECK(left_id<>right_id),
 FOREIGN KEY(tenant_id,left_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,right_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX academy_duel_left ON academy_duel_matches(tenant_id,left_id,completed_ms DESC);
CREATE INDEX academy_duel_right ON academy_duel_matches(tenant_id,right_id,completed_ms DESC);
CREATE TRIGGER academy_duel_award AFTER UPDATE OF completed_ms ON academy_duel_matches
WHEN OLD.completed_ms IS NULL AND NEW.completed_ms IS NOT NULL
BEGIN
 INSERT INTO duel_reward_ledger(tenant_id,student_id,match_id,opponent_id,earned_date,xp,coins,created_at)
 SELECT NEW.tenant_id,p.student_id,'tg:'||NEW.id,p.opponent_id,date(NEW.completed_ms/1000,'unixepoch','+5 hours'),
 CASE WHEN EXISTS(SELECT 1 FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.opponent_id=p.opponent_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours')) THEN 0
 ELSE MAX(0,MIN(p.correct*CASE WHEN NEW.outcome=p.side THEN 2 ELSE 1 END,150-COALESCE((SELECT SUM(r.xp) FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours')),0))) END,
 CASE WHEN EXISTS(SELECT 1 FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.opponent_id=p.opponent_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours')) THEN 0
 ELSE MAX(0,MIN(CASE WHEN NEW.outcome=p.side THEN p.correct ELSE p.correct/2 END,100-COALESCE((SELECT SUM(r.coins) FROM duel_reward_ledger r WHERE r.tenant_id=NEW.tenant_id AND r.student_id=p.student_id AND r.earned_date=date(NEW.completed_ms/1000,'unixepoch','+5 hours')),0))) END,
 NEW.completed_ms/1000
 FROM (SELECT NEW.left_id student_id,NEW.right_id opponent_id,NEW.left_correct correct,'left' side
 UNION ALL SELECT NEW.right_id,NEW.left_id,NEW.right_correct,'right') p
 -- A silent/disconnected opponent cannot be used to farm XP.
 WHERE EXISTS(SELECT 1 FROM json_each(NEW.left_answers) WHERE value IS NOT NULL)
   AND EXISTS(SELECT 1 FROM json_each(NEW.right_answers) WHERE value IS NOT NULL)
 ON CONFLICT DO NOTHING;
END;
